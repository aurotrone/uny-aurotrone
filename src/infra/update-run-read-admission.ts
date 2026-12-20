import type {
  AurotroneStateDatabaseOptions,
  AurotroneStateSchemaReadAdmission,
} from "../state/aurotrone-state-db-contract.js";
import { isStatePostgres } from "../state/aurotrone-state-db-engine.js";
import {
  withExistingAurotroneStateDatabaseArtifactPreservingReadOnly,
  withExistingAurotroneStateDatabaseCurrentReadOnly,
} from "../state/aurotrone-state-db-readonly.js";
import type { AurotroneStateReadOnlyDatabase } from "../state/aurotrone-state-read.types.js";
import { withEngineStoreAdmission } from "./database-engine/admission-scope.js";

export function withUpdateRunRead<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  options: AurotroneStateDatabaseOptions & { allowNativeRead?: true },
  schemaAdmission?: AurotroneStateSchemaReadAdmission,
): T | undefined {
  if (isStatePostgres()) {
    return withEngineStoreAdmission(() =>
      withExistingAurotroneStateDatabaseCurrentReadOnly(operation, options),
    );
  }
  const read = options.allowNativeRead
    ? withExistingAurotroneStateDatabaseCurrentReadOnly
    : withExistingAurotroneStateDatabaseArtifactPreservingReadOnly;
  return read(operation, options, schemaAdmission);
}
