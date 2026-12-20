import { formatErrorMessage } from "../infra/errors.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";

export const AgentDatabaseExecutionAdmissionClosedError = resolveGlobalSingleton(
  Symbol.for("aurotrone.agentDatabaseExecutionAdmissionClosedError"),
  () => class AdmissionClosedError extends Error {},
);

export const AgentDatabaseSchemaAdmissionChangedError = resolveGlobalSingleton(
  Symbol.for("aurotrone.agentDatabaseSchemaAdmissionChangedError"),
  () =>
    class SchemaAdmissionChangedError extends Error {
      constructor() {
        super("Agent schema admission changed before publication; retry the operation");
      }
    },
);

export const AgentDatabaseSchemaAdmissionInvalidError = resolveGlobalSingleton(
  Symbol.for("aurotrone.agentDatabaseSchemaAdmissionInvalidError"),
  () =>
    class SchemaAdmissionInvalidError extends Error {
      constructor() {
        super("Invalid agent schema admission receipt");
      }
    },
);

export const AgentDatabaseStartupPublicationError = resolveGlobalSingleton(
  Symbol.for("aurotrone.agentDatabaseStartupPublicationError"),
  () =>
    class StartupPublicationError extends Error {
      constructor(cause: unknown) {
        super(formatErrorMessage(cause), { cause });
      }
    },
);
