import type { SqliteWorkerCommand } from "../infra/sqlite-worker-contract.js";
import {
  createSqliteWorkerWriteAdmission,
  type SqliteWorkerStore,
} from "../infra/sqlite-worker-store.js";
import { executeExistingAurotroneStateRead } from "../state/aurotrone-state-db-readonly.js";
import type { AurotroneStateAsyncLeaseContext } from "../state/aurotrone-state-lease-context.js";
import { runWithAurotroneStateLeaseWorker } from "../state/aurotrone-state-lease-worker-operation.js";
import {
  withAurotroneStateLeaseWorkerAdmission,
  type AurotroneStateLeaseWorkerAuthority,
} from "../state/aurotrone-state-lease-worker-owner.js";
import type { AurotroneStateLeaseIdentity } from "../state/aurotrone-state-lease.types.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";
import type { AurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.types.js";
import type { AurotroneStateWorkerOperations } from "../state/aurotrone-state-worker-contract.js";
import {
  executeAurotroneStateWorker,
  runAurotroneStateWorkerOperation,
} from "../state/aurotrone-state-worker-store.js";
import { isMcpOAuthAuthorizationReceipt } from "./mcp-oauth-authorization-facts.js";
import {
  projectMcpOAuthCredentialsStatus,
  type McpOAuthPrincipalStatus,
} from "./mcp-oauth-status.js";
import { retainMcpOAuthAuthorizationState } from "./mcp-oauth-store.authorization.js";
import type { McpOAuthReadOnlyOperations } from "./mcp-oauth-store.kernel.js";
import type { McpOAuthStore, McpOAuthMutation } from "./mcp-oauth-store.types.js";
export type { McpOAuthStore } from "./mcp-oauth-store.types.js";

export type McpOAuthStoreWriteOptions = {
  storeKey: string;
  lease: AurotroneStateAsyncLeaseContext;
  context: AurotroneStateWorkerContext;
};

function readExisting<Command extends SqliteWorkerCommand<McpOAuthReadOnlyOperations>>(
  context: AurotroneStateWorkerContext,
  command: Command,
) {
  return executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    command,
    { context },
  );
}

export async function readMcpOAuthStore(
  storeKey: string,
  context: AurotroneStateWorkerContext = captureAurotroneStateWorkerContext(),
): Promise<McpOAuthStore> {
  return executeAurotroneStateWorker(context, { type: "mcpOAuth.read", input: storeKey });
}

export async function readMcpOAuthStoreReadOnly(
  storeKey: string,
  context: AurotroneStateWorkerContext = captureAurotroneStateWorkerContext(),
): Promise<McpOAuthStore> {
  const result = await readExisting(context, { type: "mcpOAuth.readOnly", input: storeKey });
  return result?.value ?? {};
}

export async function readMcpOAuthStoreStatuses(
  storeKeys: readonly string[],
  context: AurotroneStateWorkerContext = captureAurotroneStateWorkerContext(),
): Promise<McpOAuthPrincipalStatus[]> {
  if (storeKeys.length === 0) {
    return [];
  }
  const result = await readExisting(context, { type: "mcpOAuth.statuses", input: [...storeKeys] });
  return result?.value ?? storeKeys.map(() => projectMcpOAuthCredentialsStatus({}));
}

export async function listMcpOAuthStoreKeysByPrefix(
  prefix: string,
  context: AurotroneStateWorkerContext = captureAurotroneStateWorkerContext(),
): Promise<string[]> {
  const result = await readExisting(context, { type: "mcpOAuth.keys", input: prefix });
  return result?.value ?? [];
}

export async function countMcpOAuthStorePrincipals(prefix: string): Promise<number> {
  const context = captureAurotroneStateWorkerContext();
  const result = await readExisting(context, { type: "mcpOAuth.countPrincipals", input: prefix });
  return result?.value ?? 0;
}

export async function readMcpOAuthPendingAuthorization(
  state: string,
  context: AurotroneStateWorkerContext = captureAurotroneStateWorkerContext(),
): Promise<string | undefined> {
  const result = await readExisting(context, { type: "mcpOAuth.pending", input: state });
  return result?.value;
}

export function mutateMcpOAuthStore(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  mutation: McpOAuthMutation,
  authority?: AurotroneStateLeaseWorkerAuthority,
): Promise<{ store: McpOAuthStore; applied: boolean }> {
  const captured = structuredClone(mutation);
  return runMcpOAuthCredentialWrite(
    { storeKey, lease, context },
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.mutate", input: { storeKey, identity, mutation: captured } },
        { signal: lease.signal },
      ),
    authority,
  );
}

export function consumeOAuthState(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  state: string,
  authority?: AurotroneStateLeaseWorkerAuthority,
): Promise<boolean> {
  return runWithAurotroneStateLeaseWorker(
    lease,
    context,
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.consumePending", input: { storeKey, identity, state } },
        { signal: lease.signal },
      ),
    authority,
  );
}

export function writeMcpOAuthPendingAuthorization(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  state: string,
  authority?: AurotroneStateLeaseWorkerAuthority,
): Promise<void> {
  return runWithAurotroneStateLeaseWorker(
    lease,
    context,
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.writePending", input: { storeKey, identity, state } },
        { signal: lease.signal },
      ),
    authority,
  );
}

export function deleteMcpOAuthPendingAuthorization(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  authority?: AurotroneStateLeaseWorkerAuthority,
): Promise<void> {
  return runWithAurotroneStateLeaseWorker(
    lease,
    context,
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.deletePending", input: { storeKey, identity } },
        { signal: lease.signal },
      ),
    authority,
  );
}

export function clearMcpOAuthStore(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  authority?: AurotroneStateLeaseWorkerAuthority,
): Promise<void> {
  return runMcpOAuthCredentialWrite(
    { storeKey, lease, context },
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.clear", input: { storeKey, identity } },
        { signal: lease.signal },
      ),
    authority,
  );
}

async function runMcpOAuthCredentialWrite<T>(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  operation: (
    scope: Pick<SqliteWorkerStore<AurotroneStateWorkerOperations>, "execute">,
    identity: AurotroneStateLeaseIdentity,
  ) => Promise<T>,
  authority?: AurotroneStateLeaseWorkerAuthority,
): Promise<T> {
  let owner: ReturnType<typeof retainMcpOAuthAuthorizationState> | undefined;
  let settle: ReturnType<ReturnType<typeof retainMcpOAuthAuthorizationState>["fence"]> | undefined;
  let publicationSettled: Promise<void> | undefined;
  const beforeCommit = authority?.beforeCommit;
  try {
    return await withAurotroneStateLeaseWorkerAdmission(
      lease,
      context.admission.databasePath,
      (leaseScope) =>
        runAurotroneStateWorkerOperation(context, (scope) => operation(scope, leaseScope.identity), {
          assertCurrent: leaseScope.assertCurrent,
          createAdmission(retained) {
            const binding = leaseScope.createAdmission(retained);
            publicationSettled = retained.settled.then((outcome) => {
              if (!settle) {
                return;
              }
              let known = false;
              try {
                const receipt = binding.admission.committed?.facts;
                if (
                  receipt !== undefined &&
                  (!isMcpOAuthAuthorizationReceipt(receipt) || receipt.storeKey !== storeKey)
                ) {
                  throw new Error("MCP OAuth mutation returned an invalid commit receipt");
                }
                known = outcome.kind !== "unknown";
                settle(known, receipt?.authorization);
              } finally {
                settle(known);
              }
            });
            void publicationSettled.catch(() => undefined);
            return binding;
          },
        }),
      {
        ...authority,
        assertCurrent: authority?.assertCurrent ?? (() => {}),
        beforeCommit() {
          beforeCommit?.();
          owner = retainMcpOAuthAuthorizationState(context.admission, storeKey);
          settle = owner.fence();
        },
      },
    );
  } finally {
    try {
      await publicationSettled;
    } finally {
      owner?.release();
    }
  }
}

export function deleteMcpOAuthPendingAuthorizationsByPrefix(
  prefix: string,
  context: AurotroneStateWorkerContext = captureAurotroneStateWorkerContext(),
): Promise<void> {
  return runAurotroneStateWorkerOperation(
    context,
    (scope) => scope.execute({ type: "mcpOAuth.clearPendingPrefix", input: prefix }),
    {
      assertCurrent: context.admission.assertCurrent,
      createAdmission: createSqliteWorkerWriteAdmission(context.admission.assertCurrent, [
        context.admission.databasePath,
      ]),
    },
  );
}
