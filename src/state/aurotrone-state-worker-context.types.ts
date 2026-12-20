import type { SqliteWorkerStateContext } from "../infra/sqlite-worker-state-context.js";
import type {
  AurotroneDatabaseMaintenanceScope,
  AurotroneStateDatabaseReadAdmission,
} from "./aurotrone-state-db-async-lifecycle.js";

export type AurotroneStateWorkerContext = Omit<SqliteWorkerStateContext, "environment"> & {
  environment: {
    AUROTRONE_STATE_DIR: string;
    AUROTRONE_SUPERVISOR_MODE?: "external";
  };
  admission: AurotroneStateDatabaseReadAdmission;
  assertPublicationCurrent?: () => void;
  runInCapturedSchemaScope?: <T>(operation: () => T) => T;
  maintenanceScope?: AurotroneDatabaseMaintenanceScope;
};
