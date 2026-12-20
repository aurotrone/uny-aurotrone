import { resolveGlobalSingleton } from "../shared/global-singleton.js";

export type AurotroneDatabaseKind = "agent" | "state";
export type AurotroneDatabaseQuarantine = {
  kind: AurotroneDatabaseKind;
  quarantinedAt: number;
  reason: string;
};

export const DATABASE_QUARANTINE_READ_CLEANUP_ERROR_NAME = "AurotroneQuarantineReadCleanupError";

export const AurotroneQuarantineReadCleanupError = resolveGlobalSingleton(
  Symbol.for("aurotrone.quarantineReadCleanupError"),
  () =>
    class QuarantineReadCleanupError extends AggregateError {
      constructor(
        errors: unknown[],
        readonly quarantine?: AurotroneDatabaseQuarantine,
      ) {
        super(errors, "Aurotrone quarantine reader cleanup failed.", { cause: errors[0] });
        this.name = DATABASE_QUARANTINE_READ_CLEANUP_ERROR_NAME;
      }
    },
);
export type AurotroneQuarantineReadCleanupError = InstanceType<
  typeof AurotroneQuarantineReadCleanupError
>;
