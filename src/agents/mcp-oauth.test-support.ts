import type { OAuthClientProvider } from "@modelcontextprotocol/client";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "../infra/kysely-sync.js";
import { ensureMcpOAuthPendingSchema } from "../state/aurotrone-state-db-schema-additive.js";
import {
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
} from "../state/aurotrone-state-db.js";
import {
  withAurotroneStateLeaseAsync,
  type AurotroneStateAsyncLeaseContext,
} from "../state/aurotrone-state-lease.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";
import type { AurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.types.js";
import type { McpOAuthIdentity } from "./mcp-oauth-identity.js";
import { createMcpOAuthClientProvider } from "./mcp-oauth-provider.js";
import type { McpOAuthStore } from "./mcp-oauth-store.js";
import { replaceMcpOAuthStoreInDatabase, type McpOAuthDatabase } from "./mcp-oauth-store.kernel.js";

export function seedMcpOAuthStoreForTest(
  storeKey: string,
  store: McpOAuthStore,
  pendingState?: string,
): void {
  const database = openAurotroneStateDatabase();
  if (pendingState !== undefined) {
    ensureMcpOAuthPendingSchema(database.db);
  }
  runAurotroneStateWriteTransaction(
    ({ db }) => {
      replaceMcpOAuthStoreInDatabase(db, storeKey, store);
      if (pendingState !== undefined) {
        const kysely = getNodeSqliteKysely<McpOAuthDatabase>(db);
        executeSqliteQuerySync(
          db,
          kysely.deleteFrom("mcp_oauth_pending_authorizations").where("store_key", "=", storeKey),
        );
        executeSqliteQuerySync(
          db,
          kysely
            .insertInto("mcp_oauth_pending_authorizations")
            .values({ state: pendingState, store_key: storeKey, create_time: Date.now() }),
        );
      }
    },
    { database },
  );
}

export function withMcpOAuthTestLease<T>(
  storeKey: string,
  run: (lease: AurotroneStateAsyncLeaseContext, context: AurotroneStateWorkerContext) => Promise<T>,
): Promise<T> {
  const context = captureAurotroneStateWorkerContext();
  return withAurotroneStateLeaseAsync(
    { scope: "core:mcp-oauth", key: storeKey, leaseMs: 60_000, waitMs: 30_000 },
    context,
    (lease) => run(lease, context),
  );
}

export function withMcpOAuthProviderForTest<T>(
  params: Omit<Parameters<typeof createMcpOAuthClientProvider>[0], "lease" | "storeContext">,
  run: (provider: OAuthClientProvider) => Promise<T>,
): Promise<T> {
  return withMcpOAuthTestLease(params.identity.storeKey, async (lease, storeContext) => {
    const provider = await createMcpOAuthClientProvider({ ...params, lease, storeContext });
    return await run(provider);
  });
}

export async function saveMcpOAuthAccessTokenForTest(
  identity: McpOAuthIdentity,
  accessToken: string,
  expiresIn = 3600,
  issuer = "https://auth.example.test",
): Promise<void> {
  await withMcpOAuthProviderForTest({ identity }, async (provider) => {
    await provider.saveTokens({
      access_token: accessToken,
      refresh_token: "test-auth-token",
      token_type: "Bearer",
      expires_in: expiresIn,
      issuer,
    });
  });
}

export function resolvedOAuthConfig(identity: McpOAuthIdentity) {
  return {
    kind: "http" as const,
    transportType: "streamable-http" as const,
    url: identity.serverUrl,
    auth: "oauth" as const,
    description: identity.serverUrl,
    connectionTimeoutMs: 30_000,
    requestTimeoutMs: 60_000,
    supportsParallelToolCalls: false,
  };
}
