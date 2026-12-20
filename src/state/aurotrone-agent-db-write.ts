import type { DatabaseSync } from "node:sqlite";
import { isPromiseLike } from "@aurotrone/normalization-core/promise-like";
import { cloneEnvWithPlatformSemantics } from "../config/config-env-vars.js";
import { resolveStateDir } from "../config/state-dir.js";
import { assertExistingDatabaseIdentity } from "../infra/sqlite-worker-identity.js";
import { waitForAgentDatabaseWriteAdmission } from "./agent-database-preparation-context.js";
import { retainAgentDatabase } from "./aurotrone-agent-db-borrower.js";
import type {
  AurotroneAgentDatabase,
  AurotroneAgentDatabaseOptions,
} from "./aurotrone-agent-db-contract.js";
import { readAurotroneAgentDatabaseIdentity } from "./aurotrone-agent-db-identity.js";
import {
  getAurotroneAgentDatabaseIfOpen,
  withAurotroneAgentDatabaseRuntime,
} from "./aurotrone-agent-db.js";
import { resolveAurotroneAgentSqlitePath } from "./aurotrone-agent-db.paths.js";
import { runAurotroneAgentWriteAdmission } from "./aurotrone-agent-write-admission.js";

export async function withAurotroneAgentDatabaseWrite<T>(
  inputOptions: AurotroneAgentDatabaseOptions,
  operation: (database: AurotroneAgentDatabase) => T,
  expectedDatabase?: DatabaseSync,
  signal?: AbortSignal,
): Promise<T> {
  const options = {
    ...inputOptions,
    env: cloneEnvWithPlatformSemantics(inputOptions.env ?? process.env),
  };
  options.env.AUROTRONE_STATE_DIR = resolveStateDir(options.env);
  const pathname = resolveAurotroneAgentSqlitePath(options);
  options.path = pathname;
  const preparation = waitForAgentDatabaseWriteAdmission(options.agentId, {
    env: options.env,
    signal,
  });
  if (preparation) {
    await preparation;
  }
  const run = async (database: AurotroneAgentDatabase): Promise<T> => {
    const { identity, birthtime } = readAurotroneAgentDatabaseIdentity(database);
    assertExistingDatabaseIdentity(pathname, `file:${identity}`, birthtime);
    const result = operation(database);
    if (isPromiseLike(result)) {
      await result;
      throw new Error("Agent database write callbacks must remain synchronous");
    }
    return result;
  };
  return runAurotroneAgentWriteAdmission(
    options,
    async (_identity, assertCurrent) => {
      if (!expectedDatabase) {
        return await withAurotroneAgentDatabaseRuntime(options, run, assertCurrent);
      }
      const database = getAurotroneAgentDatabaseIfOpen(options);
      if (!database || database.db !== expectedDatabase || !expectedDatabase.isOpen) {
        throw new Error("Borrowed agent database closed or changed before write admission");
      }
      const release = retainAgentDatabase(expectedDatabase);
      try {
        return await run(database);
      } finally {
        release();
      }
    },
    true,
    undefined,
    signal,
  );
}
