import { assertSessionEntryCurrentAdmission } from "../config/sessions/session-entry-current-admission.js";
import type { SessionEntryCurrentCheck } from "../config/sessions/session-entry-current.types.js";
import { createSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import { executeExistingAurotroneStateRead } from "../state/aurotrone-state-db-readonly.js";
import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "../state/aurotrone-state-worker-store.js";
import {
  observeSessionUpstreamPresence,
  withSessionUpstreamPublication,
} from "./session-upstream-links-publication.js";
import type { SessionUpstreamLink } from "./session-upstream-links.kernel.js";
import type { SessionUpstreamSettlement } from "./session-upstream-links.worker-contract.js";

export type SessionUpstreamLinkReadSource = ReturnType<typeof captureSessionUpstreamLinkReadSource>;

export function captureSessionUpstreamLinkReadSource() {
  const context = captureAurotroneStateWorkerContext();
  return {
    context,
    present: context.admission.identity.key.startsWith("file:"),
    assertCurrent() {
      context.admission.assertCurrent();
    },
  };
}

export async function prepareSessionUpstreamLink(
  source: SessionUpstreamLinkReadSource,
  sessionKey: string,
  agentId: string,
): Promise<SessionUpstreamLink | undefined> {
  source.assertCurrent();
  if (!source.present) {
    return undefined;
  }
  const { context } = source;
  const result = await executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    { type: "sessionUpstream.read", input: { sessionKey, agentId } },
    { context, current: true },
  );
  source.assertCurrent();
  if (!result) {
    throw new Error("Session upstream source is unavailable");
  }
  return result.link;
}

export async function prepareSessionUpstreamPresence(
  source: SessionUpstreamLinkReadSource,
  sessionKey: string,
  agentId: string,
) {
  const presence = observeSessionUpstreamPresence(source.context, sessionKey, agentId);
  try {
    const link = await prepareSessionUpstreamLink(source, sessionKey, agentId);
    presence.seed(link !== undefined);
    return {
      link,
      current: presence.current,
      [Symbol.dispose]: presence.release,
    };
  } catch (error) {
    presence.release();
    throw error;
  }
}

export function settleSessionUpstreamLink(
  expected: SessionUpstreamLink,
  settlement: SessionUpstreamSettlement,
  options: AurotroneStateDatabaseOptions & {
    assertCurrent: () => void;
    sessionEntryCurrent?: SessionEntryCurrentCheck;
  },
): Promise<boolean> {
  const context = captureAurotroneStateWorkerContext(options);
  const { assertCurrent, sessionEntryCurrent } = options;
  const input = {
    expected,
    settlement,
    sessionEntryCurrentSource: sessionEntryCurrent?.source,
  };
  return runAurotroneStateWorkerOperation(
    context,
    (scope) => scope.execute({ type: "sessionUpstream.settle", input }),
    {
      assertCurrent,
      createAdmission: withSessionUpstreamPublication(
        () => ({
          nativeLocations: [context.admission.databasePath],
          admission: createSqliteWorkerOperationAdmission((request, grant) => {
            if (request.stage !== "transaction" && request.stage !== "commit") {
              throw new Error("Upstream settlement requires transaction admission");
            }
            context.admission.assertCurrent();
            assertCurrent();
            assertSessionEntryCurrentAdmission(request, sessionEntryCurrent);
            grant();
          }),
        }),
        context,
      ),
    },
  );
}
