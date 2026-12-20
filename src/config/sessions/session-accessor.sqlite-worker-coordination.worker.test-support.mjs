import { once } from "node:events";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";

const { register } = await import(workerData.sourceLoaderUrl);
register();
const { runWithSqliteMutationWorkerCoordination } =
  await import("./session-accessor.sqlite-worker-coordination.ts");
const { acquireGatewayStateOwner } = await import("../../infra/gateway-state-owner.ts");
const { readGatewayLockProcessNamespace } = await import("../../infra/gateway-lock-payload.ts");
const { claimAurotroneAgentDatabaseLease, releaseAurotroneAgentDatabaseLease } =
  await import("../../state/aurotrone-agent-db-lease.ts");
const { closeAurotroneStateDatabase } = await import("../../state/aurotrone-state-db.ts");
const [coordination] = await once(parentPort, "message");
const execute = () =>
  runWithSqliteMutationWorkerCoordination(
    coordination,
    { agentId: workerData.operation, path: workerData.agentPath },
    async (options) => {
      if (workerData.operation === "hold") {
        const stateDir = coordination.stateContext.environment.AUROTRONE_STATE_DIR;
        const owner = acquireGatewayStateOwner({
          databasePath: coordination.databasePath,
          payload: {
            pid: process.pid,
            processNamespace: readGatewayLockProcessNamespace(),
            createdAt: new Date().toISOString(),
            configPath: path.join(stateDir, "aurotrone.json"),
            stateDir,
            role: "gateway",
          },
        });
        try {
          parentPort.postMessage("held", []);
          const release = new Int32Array(workerData.release);
          Atomics.wait(release, 0, 0);
        } finally {
          owner.release();
        }
      } else if (workerData.operation === "create-quarantine") {
        const { ensureAurotroneQuarantineStore } =
          await import("../../state/aurotrone-quarantine-store.ts");
        ensureAurotroneQuarantineStore(options.env);
        parentPort.postMessage("created", []);
      } else if (workerData.operation === "cold-quarantine") {
        const { openAurotroneStateDatabase, runAurotroneStateWriteTransaction } =
          await import("../../state/aurotrone-state-db.ts");
        const { readAurotroneDatabaseQuarantineFailure } =
          await import("../../state/aurotrone-quarantine-store.ts");
        const database = openAurotroneStateDatabase({ env: options.env });
        runAurotroneStateWriteTransaction(
          () => {
            parentPort.postMessage("held", []);
            Atomics.wait(new Int32Array(workerData.release), 0, 0);
            const failure = readAurotroneDatabaseQuarantineFailure("agent", workerData.agentPath, {
              env: options.env,
            });
            if (failure) {
              throw failure;
            }
          },
          { database, env: options.env },
        );
        closeAurotroneStateDatabase();
        parentPort.postMessage("checked", []);
      } else {
        const lease = claimAurotroneAgentDatabaseLease(options);
        releaseAurotroneAgentDatabaseLease(lease, { env: options.env });
        closeAurotroneStateDatabase();
        parentPort.postMessage("claimed", []);
      }
    },
  );
if (coordination.fallbackAdmission) {
  const { withSqliteDatabaseAdmissionExchange } =
    await import("../../infra/sqlite-database-admission.ts");
  const { exchangeSqliteDatabaseAdmissions } =
    await import("../../infra/sqlite-worker-database-admission-relay.ts");
  await withSqliteDatabaseAdmissionExchange(
    (...args) => exchangeSqliteDatabaseAdmissions(coordination.fallbackAdmission, ...args),
    execute,
  );
  coordination.fallbackAdmission.close();
} else {
  await execute();
}
parentPort.close();
