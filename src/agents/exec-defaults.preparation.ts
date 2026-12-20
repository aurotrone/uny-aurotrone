import { prepareExecApprovalsCurrentRead } from "../infra/exec-approvals-store.js";
import {
  captureAurotroneStateWorkerContext,
  prepareAurotroneStateReadSource,
} from "../state/aurotrone-state-worker-context.js";
import {
  prepareExecDefaults,
  resolveExecConfigState,
  resolvePreparedExecDefaultsAsync,
  type ResolveExecDefaultsParams,
  type ResolvedExecDefaults,
} from "./exec-defaults.js";
import { withSandboxRuntimeStatusInWorker } from "./sandbox/runtime-status.js";
import type { PreparedToolConstruction } from "./tool-construction-preparation.js";

export async function withPreparedExecDefaults<T>(
  params: ResolveExecDefaultsParams,
  shared: PreparedToolConstruction,
  consume: (
    defaults: ResolvedExecDefaults,
    prepareCurrentRead: () => Promise<() => ResolvedExecDefaults>,
  ) => Promise<T>,
): Promise<T> {
  const { agentId } = resolveExecConfigState(params);
  const scope = { cfg: params.cfg, agentId, sessionKey: params.sessionKey };
  return await withSandboxRuntimeStatusInWorker(scope, shared, async (sandbox) => {
    const preparation = prepareExecDefaults(params, sandbox);
    const defaults = await resolvePreparedExecDefaultsAsync(preparation, shared.loadExecApprovals);
    shared.assertCurrent();
    const context =
      preparation.kind === "needs-approvals"
        ? captureAurotroneStateWorkerContext({ env: shared.env })
        : undefined;
    const source =
      context &&
      prepareAurotroneStateReadSource({
        path: context.admission.databasePath,
        env: context.environment,
      });
    return await consume(defaults, async () => {
      if (preparation.kind === "resolved") {
        return () => preparation.defaults;
      }
      if (!source) {
        throw new Error("Exec approval source is unavailable");
      }
      const read = await source.withCurrent(prepareExecApprovalsCurrentRead);
      return () => preparation.resolve(read());
    });
  });
}
