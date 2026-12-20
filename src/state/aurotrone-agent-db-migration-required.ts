import { StartupMaintenanceRequiredError } from "../infra/startup-maintenance-required.js";

export class AurotroneAgentDatabaseMediaMigrationRequiredError extends StartupMaintenanceRequiredError {
  constructor(
    readonly pathname: string,
    readonly schemaVersion: number,
  ) {
    super(
      "agent-media",
      `Aurotrone agent database ${pathname} uses schema version ${schemaVersion}; run aurotrone doctor --fix to migrate persisted media before using it.`,
    );
    this.name = "AurotroneAgentDatabaseMediaMigrationRequiredError";
  }
}
