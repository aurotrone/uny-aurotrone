import path from "node:path";
import { normalizeHomeDirValue } from "@aurotrone/normalization-core/home-dir";
import { cloneEnvWithPlatformSemantics } from "../config/config-env-vars.js";
import { captureRuntimeConfig } from "../config/runtime-source-projection.js";
import type { SessionEntryCohortReader } from "../config/sessions/session-entry-read-runtime.types.js";
import { captureSessionTranscriptStorageEnvironment } from "../config/sessions/transcript-target-binding.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { ExecApprovalsFile } from "../infra/exec-approvals-core.js";
import { loadExecApprovalsReadOnlyAsync } from "../infra/exec-approvals-store.js";
import { resolveRequiredHomeDir } from "../infra/home-dir.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";
import {
  captureTemplateInstallSchemaVersionFacts,
  prepareTemplateInstallSchemaVersions,
  withTemplateInstallSchemaVersionFacts,
} from "../templates/provenance-runtime-read.js";
import { collectTemplateToolPolicyCandidates } from "../templates/tool-policy-candidates.js";
export type ToolConstructionPreparationOptions = {
  signal?: AbortSignal;
  assertCurrent?: () => void;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  reader?: SessionEntryCohortReader;
};

type CapturedToolConstruction = {
  config: AurotroneConfig | undefined;
  env: NodeJS.ProcessEnv;
  cwd: string;
  statePath: string;
  admitStateRead: () => void;
  assertCurrent: () => void;
};

export type PreparedToolConstruction = Omit<
  CapturedToolConstruction,
  "statePath" | "admitStateRead"
> & {
  loadExecApprovals: () => Promise<ExecApprovalsFile>;
  reader?: SessionEntryCohortReader;
};

function captureToolConstructionScope(
  config: AurotroneConfig | undefined,
  options: ToolConstructionPreparationOptions,
): CapturedToolConstruction {
  const env = cloneEnvWithPlatformSemantics(options.env ?? process.env);
  const cwd = path.resolve(options.cwd ?? process.cwd());
  for (const key of ["HOME", "USERPROFILE", "PREFIX"] as const) {
    const value = normalizeHomeDirValue(env[key]);
    if (value) {
      env[key] = path.resolve(cwd, value);
    }
  }
  const explicitHome = normalizeHomeDirValue(env.AUROTRONE_HOME);
  if (explicitHome && !/^~(?:[\\/]|$)/u.test(explicitHome)) {
    env.AUROTRONE_HOME = path.resolve(cwd, explicitHome);
  }
  env.AUROTRONE_HOME = resolveRequiredHomeDir(env);
  const stateDir = env.AUROTRONE_STATE_DIR?.trim();
  if (stateDir && !/^~(?:[\\/]|$)/u.test(stateDir)) {
    env.AUROTRONE_STATE_DIR = path.resolve(cwd, stateDir);
  }
  Object.assign(env, captureSessionTranscriptStorageEnvironment(env));
  const capturedConfig = config ? captureRuntimeConfig(config) : undefined;
  const statePath = path.resolve(cwd, resolveAurotroneStateSqlitePath(env));
  let assertStateCurrent: (() => void) | undefined;
  const assertCurrent = () => {
    options.signal?.throwIfAborted();
    options.assertCurrent?.();
    options.reader?.assertCurrent();
    assertStateCurrent?.();
  };
  assertCurrent();
  return {
    config: capturedConfig,
    env,
    cwd,
    statePath,
    admitStateRead: () => {
      assertCurrent();
      assertStateCurrent ??= captureAurotroneStateWorkerContext({ path: statePath, env }).admission
        .assertCurrent;
      assertCurrent();
    },
    assertCurrent,
  };
}

async function loadToolConstructionExecApprovals(
  scope: CapturedToolConstruction,
): Promise<ExecApprovalsFile> {
  const { statePath, env, assertCurrent } = scope;
  scope.admitStateRead();
  const file = await loadExecApprovalsReadOnlyAsync({ path: statePath, env });
  assertCurrent();
  return file;
}

export async function withPreparedToolConstruction<T>(
  config: AurotroneConfig | undefined,
  options: ToolConstructionPreparationOptions,
  consume: (facts: PreparedToolConstruction) => T | Promise<T>,
): Promise<T> {
  const scope = captureToolConstructionScope(config, options);
  const { config: capturedConfig, env, cwd, statePath, assertCurrent } = scope;
  const run = async () => {
    let active = true;
    const assertPreparedCurrent = () => {
      if (!active) {
        throw new Error("Tool construction preparation has ended");
      }
      assertCurrent();
    };
    try {
      assertPreparedCurrent();
      const result = await consume({
        config: capturedConfig,
        env,
        cwd,
        reader: options.reader,
        loadExecApprovals: async () => {
          assertPreparedCurrent();
          const approvals = await loadToolConstructionExecApprovals(scope);
          assertPreparedCurrent();
          return approvals;
        },
        assertCurrent: assertPreparedCurrent,
      });
      assertPreparedCurrent();
      return result;
    } finally {
      active = false;
    }
  };
  if (!capturedConfig || collectTemplateToolPolicyCandidates(capturedConfig).length === 0) {
    return await run();
  }
  scope.admitStateRead();
  const provenance = await prepareTemplateInstallSchemaVersions({
    path: statePath,
    env,
    artifactPreservingReadOnly: false,
  });
  assertCurrent();
  provenance.publish();
  assertCurrent();
  const provenanceFacts = captureTemplateInstallSchemaVersionFacts({ path: statePath, env });
  return await withTemplateInstallSchemaVersionFacts(provenanceFacts, async () => {
    const { prepareCapturedTemplateToolPolicyConsent } =
      await import("../templates/tool-policy-runtime.js");
    assertCurrent();
    prepareCapturedTemplateToolPolicyConsent(capturedConfig, { path: statePath, env });
    return await run();
  });
}
