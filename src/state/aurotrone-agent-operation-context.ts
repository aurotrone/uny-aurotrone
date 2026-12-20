import type { Transferable } from "node:worker_threads";
import type { SqliteTransactionOptions } from "../infra/sqlite-transaction.js";
import type { DatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import type {
  AurotroneAgentDatabase,
  AurotroneAgentDatabaseOptions,
} from "./aurotrone-agent-db-contract.js";
import type { AurotroneStateDatabase } from "./aurotrone-state-db-contract.js";

export type AgentWorkerOperationContext = {
  open: () => AurotroneAgentDatabase;
  options: AurotroneAgentDatabaseOptions & { path: string };
  admit: (
    stage: "prepare" | "transaction" | "commit",
    publication?: unknown,
    transferList?: Transferable[],
  ) => void;
  writeTransaction: <T>(
    operationLabel: string,
    owner: string,
    write: (current: AurotroneAgentDatabase) => T,
    diagnosticContext?: SqliteTransactionOptions["diagnosticContext"],
    singleStatement?: boolean,
  ) => T;
  writeSharedTransaction?: <T>(
    source: DatabasePathIdentity,
    write: (current: AurotroneStateDatabase) => T,
  ) => T;
};
