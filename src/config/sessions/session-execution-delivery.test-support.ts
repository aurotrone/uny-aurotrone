import type {
  AgentDatabaseExecutionScope,
  AurotroneAgentDatabaseExecution,
} from "../../state/aurotrone-agent-execution-contract.js";

type ExecutionModule = typeof import("../../state/aurotrone-agent-execution.js");

export function decorateSessionExecutionCaptures(
  actual: ExecutionModule,
  decorateWorker: (worker: AgentDatabaseExecutionScope) => AgentDatabaseExecutionScope,
  release?: (owner: AurotroneAgentDatabaseExecution) => Promise<void>,
): Pick<
  ExecutionModule,
  "captureAurotroneAgentDatabaseExecution" | "captureAurotroneAgentDatabaseExecutionAsync"
> {
  const decorate = <Execution extends AurotroneAgentDatabaseExecution>(
    owner: Execution,
  ): Execution => ({
    ...owner,
    get fileIdentity() {
      return owner.fileIdentity;
    },
    runExisting: (source, operation, options) =>
      owner.runExisting(source, (worker) => operation(decorateWorker(worker)), options),
    ...(release ? { release: () => release(owner) } : {}),
  });
  return {
    captureAurotroneAgentDatabaseExecution: (
      ...args: Parameters<typeof actual.captureAurotroneAgentDatabaseExecution>
    ) => decorate(actual.captureAurotroneAgentDatabaseExecution(...args)),
    captureAurotroneAgentDatabaseExecutionAsync: async (
      ...args: Parameters<typeof actual.captureAurotroneAgentDatabaseExecutionAsync>
    ) => decorate(await actual.captureAurotroneAgentDatabaseExecutionAsync(...args)),
  };
}
