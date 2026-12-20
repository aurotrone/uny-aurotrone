import { assertCronStateReadSchemaReadOnly } from "../../../cron/store/read-only.js";
import { isSqliteSchemaVersionError } from "../../../infra/sqlite-user-version.js";
import { isStatePostgres } from "../../../state/aurotrone-state-db-engine.js";
import { withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync } from "../../../state/aurotrone-state-db-readonly.js";

export async function assertCronStateSchemaSupportedAsync(env?: NodeJS.ProcessEnv): Promise<void> {
  if (isStatePostgres()) {
    await assertCronStateReadSchemaReadOnly(env);
    return;
  }
  await withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync(() => undefined, { env });
}

export function rethrowSqliteSchemaVersionError(error: unknown): void {
  if (isSqliteSchemaVersionError(error)) {
    throw error;
  }
}
