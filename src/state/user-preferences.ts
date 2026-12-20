import { isDeepStrictEqual } from "node:util";
import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import type { Result } from "@aurotrone/normalization-core/result";
import {
  personalSessionPinKeys,
  UI_RAIL_SHORTCUTS_PREFERENCE_KEY,
} from "../../packages/gateway-protocol/src/schema/ui-navigation-preferences.js";
import { createSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import type { RetainedWorkerTransactionAdmission } from "../infra/sqlite-worker-operation-settlement.js";
import { executeExistingAurotroneStateRead } from "./aurotrone-state-db-readonly.js";
import type { AurotroneStateDatabaseOptions } from "./aurotrone-state-db.js";
import {
  captureAurotroneStateReadWorkerContext,
  captureAurotroneStateWorkerContext,
} from "./aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "./aurotrone-state-worker-store.js";
import {
  afterUserPreferenceOperationSettled,
  beginUserPreferenceMutation,
  captureUserPreferenceRead,
  readPublishedSidebarOrder,
  waitForUserPreferenceReadPermits,
} from "./user-preferences-publication.js";
import {
  updatesGitCoauthorPreference,
  updatesPersonalSessionPins,
} from "./user-preferences.store.js";
import type {
  CanonicalUserPreferences,
  PreparedUserPreferenceUpdate,
  UserPreferenceCoauthorMutation,
  UserPreferenceError,
} from "./user-preferences.types.js";
import { prepareUserPreferenceUpdate } from "./user-preferences.validation.js";
import { fenceUserProfileMutationAuthority } from "./user-profile-events.js";

async function readPreferenceValues(
  context: ReturnType<typeof captureAurotroneStateReadWorkerContext>,
  profileIds: readonly string[],
  key: string,
) {
  const reply = await executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    { type: "userPreferences.values", profileIds, key },
    { context, current: true },
  );
  return reply?.values ?? new Map<string, unknown>();
}

export async function getUserPreferenceValues(
  profileIds: readonly string[],
  key: string,
  options: AurotroneStateDatabaseOptions = {},
): Promise<{ values: Map<string, unknown>; isCurrent: () => boolean }> {
  if (profileIds.length === 0) {
    return { values: new Map(), isCurrent: () => true };
  }
  const ids = [...new Set(profileIds)];
  const context = captureAurotroneStateReadWorkerContext(options);
  const isCurrent = await captureUserPreferenceRead(context.admission);
  return { values: await readPreferenceValues(context, ids, key), isCurrent };
}

export function readProfileSidebarOrder(
  profileId: string,
  aliases: ReadonlySet<string>,
  options: AurotroneStateDatabaseOptions = {},
) {
  const context = captureAurotroneStateReadWorkerContext(options);
  return readPublishedSidebarOrder(context.admission, profileId, aliases, async () => {
    const values = await readPreferenceValues(
      context,
      [profileId],
      UI_RAIL_SHORTCUTS_PREFERENCE_KEY,
    );
    const raw = values.get(profileId);
    return [...personalSessionPinKeys(Array.isArray(raw) ? raw : [])];
  });
}

export async function getCanonicalUserPreferences(
  profileId: string,
  keys?: readonly string[],
  options: Pick<AurotroneStateDatabaseOptions, "path" | "env"> = {},
): Promise<CanonicalUserPreferences | undefined> {
  const context = captureAurotroneStateReadWorkerContext(options);
  const reply = await executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    { type: "userPreferences.read", profileId, keys: keys?.slice() },
    { context, current: true },
  );
  return reply?.preferences;
}

export async function setCanonicalUserPreferences(
  profileId: string,
  entries: Record<string, unknown>,
  options: Pick<AurotroneStateDatabaseOptions, "path" | "env"> & {
    assertCurrent?: () => void;
    expectedEntries?: Record<string, unknown>;
    cronFailure?: PreparedUserPreferenceUpdate["cronFailure"];
    trustedProxyGitCoauthor?: true;
    organizationPolicy?: string | null;
  } = {},
): Promise<
  Result<{ profileId: string; acknowledgedAtMs?: number }, UserPreferenceError> | undefined
> {
  const prepared = prepareUserPreferenceUpdate(entries, options.expectedEntries, options);
  if (!prepared.ok) {
    return prepared;
  }
  const context = captureAurotroneStateWorkerContext(options);
  const finishMutation = beginUserPreferenceMutation(context.admission, {
    profileId,
    keys: Object.keys(entries),
  });
  let retained: RetainedWorkerTransactionAdmission | undefined;
  let publicationSettled: Promise<void> | undefined;
  try {
    if (updatesPersonalSessionPins(prepared.value)) {
      await waitForUserPreferenceReadPermits(context.admission);
    }
    return await runAurotroneStateWorkerOperation(
      context,
      (scope) =>
        scope.execute({
          type: "userPreferences.write",
          input: { profileId, update: { ...prepared.value, cronFailure: options.cronFailure } },
        }),
      {
        assertCurrent: options.assertCurrent,
        createAdmission: (operation) => {
          retained = operation;
          let pending:
            | {
                facts: UserPreferenceCoauthorMutation;
                fence: ReturnType<typeof fenceUserProfileMutationAuthority>;
                granted: boolean;
              }
            | undefined;
          const admission = createSqliteWorkerOperationAdmission((request, grant) => {
            context.admission.assertCurrent();
            options.assertCurrent?.();
            if (request.stage === "transaction") {
              grant();
              return;
            }
            if (request.stage !== "commit") {
              throw new Error("Profile preference mutation requires transaction admission");
            }
            if (request.facts === undefined) {
              grant();
              return;
            }
            if (
              !updatesGitCoauthorPreference(prepared.value) ||
              !isRecord(request.facts) ||
              request.facts.kind !== "user-preference-coauthor" ||
              typeof request.facts.profileId !== "string" ||
              request.facts.profileId.length === 0
            ) {
              throw new Error("Profile preference mutation returned invalid authority facts");
            }
            const facts: UserPreferenceCoauthorMutation = {
              kind: "user-preference-coauthor",
              profileId: request.facts.profileId,
            };
            pending = {
              facts,
              fence: fenceUserProfileMutationAuthority(context.admission, {
                profiles: [facts.profileId],
                identities: [],
                channels: [],
              }),
              granted: false,
            };
            pending.granted = grant();
          });
          publicationSettled = operation.settled.then((settlement) => {
            let committed = false;
            let receiptValid = false;
            try {
              const receipt = admission.committed;
              if (receipt && pending) {
                if (!isDeepStrictEqual(receipt.facts, pending.facts)) {
                  throw new Error("Profile preference receipt changed its prepared mutation");
                }
                committed = true;
              }
              receiptValid = true;
            } finally {
              pending?.fence.settle(
                !pending.granted || committed || (receiptValid && settlement.kind === "completed"),
              );
            }
          });
          void publicationSettled.catch(() => undefined);
          return { admission, nativeLocations: [context.admission.databasePath] };
        },
      },
    );
  } finally {
    try {
      await publicationSettled;
    } finally {
      if (retained && updatesPersonalSessionPins(prepared.value)) {
        afterUserPreferenceOperationSettled(retained, finishMutation);
      } else {
        finishMutation();
      }
    }
  }
}
