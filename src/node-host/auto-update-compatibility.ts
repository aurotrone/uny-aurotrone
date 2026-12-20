import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { asNullableRecord } from "@aurotrone/normalization-core/record-coerce";
import { normalizeNullableString } from "@aurotrone/normalization-core/string-coerce";
import { resolveAurotroneCliInvocation } from "../../cli-invocation.mjs";
import { tryReadJson } from "../infra/json-files.js";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import { statIfExists } from "../infra/path-existence.js";
import { resolveExternalPackageRuntimeEntrypointUrl } from "../infra/runtime-process-url.js";
import { resolveRuntimeArgs } from "../infra/runtime-worker-url.js";
import {
  resolveSqliteInspectionBudget,
  runSqliteReadOnlyWorker,
} from "../infra/sqlite-readonly-worker.js";
import { prepareSqliteReadOnlyLocation } from "../infra/sqlite-snapshot-source.js";
import { prepareGitCandidateNodeRuntime } from "../infra/update-runner-git-node-preflight.js";
import { runCommandWithTimeout } from "../process/exec.js";
import { AUROTRONE_AGENT_SCHEMA_VERSION } from "../state/aurotrone-agent-db-contract.js";
import { readAgentDatabasePreflightTargets } from "../state/aurotrone-agent-db-registry.read.js";
import { preflightAurotroneDatabaseSchemas } from "../state/aurotrone-database-preflight.js";
import {
  parsePackageAurotroneSchemaVersions,
  type AurotroneSchemaVersions,
} from "../state/aurotrone-schema-versions.js";
import { AUROTRONE_STATE_SCHEMA_VERSION } from "../state/aurotrone-state-db-contract.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";

const MANUAL_UPDATE_GUIDANCE =
  "Update Aurotrone manually with aurotrone update, then restart the node.";

export function assertNodeRuntimeSchemaVersions(
  schemaVersions: AurotroneSchemaVersions | undefined,
): asserts schemaVersions is AurotroneSchemaVersions {
  if (
    schemaVersions?.state !== AUROTRONE_STATE_SCHEMA_VERSION ||
    schemaVersions.agent !== AUROTRONE_AGENT_SCHEMA_VERSION
  ) {
    throw new Error(
      `Node auto-update deferred: the release changes database schemas. ${MANUAL_UPDATE_GUIDANCE}`,
    );
  }
}

export async function readNodeRuntimeUpdateManifest(packageRoot: string): Promise<{
  version: string;
  schemaVersions: AurotroneSchemaVersions;
}> {
  const manifest = asNullableRecord(
    await tryReadJson<unknown>(path.join(packageRoot, "package.json"), { maxBytes: 1024 * 1024 }),
  );
  const version = normalizeNullableString(manifest?.version);
  if (manifest?.name !== "aurotrone" || !version) {
    throw new Error("Node auto-update candidate has no valid Aurotrone package manifest.");
  }
  const schemaVersions = parsePackageAurotroneSchemaVersions(manifest);
  assertNodeRuntimeSchemaVersions(schemaVersions);
  for (const relativePath of [
    "aurotrone.mjs",
    "node-host-launcher.mjs",
    "dist/node-host-launcher-bootstrap.js",
  ]) {
    if (!(await fs.stat(path.join(packageRoot, relativePath))).isFile()) {
      throw new Error(`Node auto-update candidate is missing ${relativePath}.`);
    }
  }
  const entrypoints = await Promise.all(
    ["dist/entry.js", "dist/entry.mjs"].map(async (relativePath) => {
      return (await statIfExists(path.join(packageRoot, relativePath)))?.isFile() ?? false;
    }),
  );
  if (!entrypoints.some(Boolean)) {
    throw new Error("Node auto-update candidate is missing its built CLI entrypoint.");
  }
  return { version, schemaVersions };
}

export async function assertNodeRuntimeUpdateCompatible(params: {
  packageRoot: string;
  stateDir: string;
  signal?: AbortSignal;
}): Promise<void> {
  params.signal?.throwIfAborted();
  const { schemaVersions } = await readNodeRuntimeUpdateManifest(params.packageRoot);
  const nodeRuntimeFailure = process.versions.bun
    ? null
    : (await prepareGitCandidateNodeRuntime(params.packageRoot, undefined, "current-runtime")).step;
  if (nodeRuntimeFailure) {
    throw new Error(
      nodeRuntimeFailure.stderrTail ?? "Node runtime is incompatible with the update.",
    );
  }
  const env = { ...process.env, AUROTRONE_STATE_DIR: params.stateDir };
  const current = await preflightAurotroneDatabaseSchemas({
    env,
    signal: params.signal,
    supportedVersions: schemaVersions,
    verifyCurrentSchemaShape: true,
  });
  if (
    current.incompatible.length ||
    current.indeterminate.length ||
    current.pendingMigrations?.length
  ) {
    const reason = current.indeterminate.length
      ? `could not check existing databases. ${current.indeterminate.map((database) => database.reason).join(" ")}`
      : "existing databases require migration or repair.";
    throw new Error(`Node auto-update deferred: ${reason} ${MANUAL_UPDATE_GUIDANCE}`);
  }
  const statePath = resolveAurotroneStateSqlitePath(env);
  if (!(await statIfExists(statePath))) {
    return;
  }

  const preflightCopy = async (sourcePath: string, agentId?: string) => {
    const copy = await prepareSqliteReadOnlyLocation(await fs.realpath(sourcePath), {
      preserveSourceArtifacts: true,
      signal: params.signal,
    });
    let outcome:
      | { agents: ReturnType<typeof readAgentDatabasePreflightTargets> }
      | { error: unknown };
    try {
      const consolidated = await runSqliteReadOnlyWorker(copy.location, {
        mode: "consolidated",
        stagingRoot: path.dirname(copy.location),
        signal: params.signal,
      });
      const { timeoutMs } = resolveSqliteInspectionBudget(
        "node update compatibility",
        sourcePath,
        (await fs.stat(consolidated)).size,
      );
      const invocation = resolveAurotroneCliInvocation({
        execArgv: resolveRuntimeArgs(),
        entryPath: fileURLToPath(
          resolveExternalPackageRuntimeEntrypointUrl("cliLauncher", params.packageRoot),
        ),
        args: [
          "database",
          agentId === undefined ? "preflight" : "preflight-agent",
          consolidated,
          ...(agentId === undefined ? [] : ["--agent-id", agentId]),
          "--json",
        ],
      });
      const result = await runCommandWithTimeout([invocation.command, ...invocation.args], {
        timeoutMs,
        signal: params.signal,
        killProcessTree: true,
        env,
      });
      let report: Record<string, unknown> | null = null;
      try {
        report = asNullableRecord(JSON.parse(result.stdout));
      } catch {}
      const expectedSchema =
        agentId === undefined
          ? "aurotrone.state-schema-preflight.v1"
          : "aurotrone.agent-schema-preflight.v1";
      if (result.code !== 0 || report?.schema !== expectedSchema || report.status !== "exact") {
        const detail = normalizeNullableString(report?.reason) ?? result.stderr.trim();
        throw new Error(
          `Node auto-update candidate rejected the copied database${detail ? `: ${detail}` : "."} ${MANUAL_UPDATE_GUIDANCE}`,
        );
      }
      if (agentId !== undefined) {
        outcome = { agents: [] };
      } else {
        const database = openNodeSqliteDatabase(consolidated, { readOnly: true });
        try {
          outcome = { agents: readAgentDatabasePreflightTargets(database, statePath) };
        } finally {
          database.close();
        }
      }
    } catch (error) {
      outcome = { error };
    }
    try {
      if (!(await copy.cleanupAsync())) {
        throw new Error(
          `Node auto-update database snapshot cleanup failed: ${copy.cleanupRoot ?? copy.location}`,
        );
      }
    } catch (error) {
      throw "error" in outcome
        ? new AggregateError(
            [outcome.error, error],
            "Node auto-update compatibility and cleanup failed",
          )
        : error;
    }
    if ("error" in outcome) {
      throw outcome.error;
    }
    return outcome.agents;
  };
  const agents = await preflightCopy(statePath);
  for (const agent of agents) {
    if (!(await statIfExists(agent.path))) {
      continue;
    }
    await preflightCopy(agent.path, agent.agentId);
  }
  params.signal?.throwIfAborted();
}
