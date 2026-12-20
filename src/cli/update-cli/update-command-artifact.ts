import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { assertDirectoryIdentitySync, readDirectoryIdentity } from "@aurotrone/fs-safe/advanced";
import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import { valid as validSemver } from "semver";
import { GATEWAY_CONFIG_SELECTION_ENV_KEYS } from "../../config/gateway-env-selection.js";
import { GATEWAY_SERVICE_SELECTOR_ENV_KEYS } from "../../daemon/constants.js";
import { removePathWithinRoot } from "../../infra/fs-safe-remove.js";
import { compareSemverStrings } from "../../infra/npm-registry-spec.js";
import { createPrivateSqliteTempDirectory } from "../../infra/sqlite-private-directory.js";
import { SUPERVISOR_HINT_ENV_VARS } from "../../infra/supervisor-markers.js";
import { resolvePreferredAurotroneTmpDir } from "../../infra/tmp-aurotrone-dir.js";
import { createUpdatePreflightFailure } from "../../infra/update-preflight-details.js";
import { hasCommandProcessCleanupError } from "../../process/exec-result.js";
import { parseAurotroneSchemaVersions } from "../../state/aurotrone-schema-versions.js";
import { createUpdateProgress } from "./progress.js";
import type { InitializedUpdate } from "./update-command-initialization.js";
import { withUpdateInitializationCleanup } from "./update-command-initialization.js";
import { stagePackageInstallUpdate } from "./update-command-package.js";

type StageParams = Parameters<typeof stagePackageInstallUpdate>[0];
type ArtifactInitialization = Pick<InitializedUpdate, "stagedPackage"> & {
  target: Pick<
    NonNullable<InitializedUpdate["target"]>,
    | "currentVersion"
    | "targetVersion"
    | "packageTargetSchemaVersions"
    | "packageRuntimeTarget"
    | "downgradeRisk"
    | "packageAlreadyCurrent"
    | "refuseUpdate"
  >;
};

export async function withPrivateStagedPackageInstall<T>(
  params: StageParams,
  use: (candidate: {
    stage: Awaited<ReturnType<typeof stagePackageInstallUpdate>>;
    manifest: unknown;
  }) => Promise<T>,
): Promise<T> {
  const rootIdentity = await readDirectoryIdentity(resolvePreferredAurotroneTmpDir());
  const root = rootIdentity.realPath;
  const assertRoot = () => assertDirectoryIdentitySync(root, rootIdentity);
  assertRoot();
  const home = await createPrivateSqliteTempDirectory(root, "aurotrone-update-artifact-");
  assertRoot();
  const homeIdentity = await readDirectoryIdentity(home);
  const assertWorkspace = () => {
    assertRoot();
    assertDirectoryIdentitySync(home, homeIdentity);
  };
  assertWorkspace();
  let retainWorkspace = false;
  return await withUpdateInitializationCleanup(
    async () => {
      try {
        const state = path.join(home, "state");
        const tmp = path.join(home, "tmp");
        await fs.mkdir(tmp);
        assertWorkspace();
        const env = { ...params.installEnv };
        for (const key of [
          ...[...GATEWAY_CONFIG_SELECTION_ENV_KEYS].filter(
            (selector) => selector.startsWith("AUROTRONE_") || selector === "PI_CODING_AGENT_DIR",
          ),
          ...GATEWAY_SERVICE_SELECTOR_ENV_KEYS,
          ...SUPERVISOR_HINT_ENV_VARS,
          "STATE_DIRECTORY",
          "NODE_COMPILE_CACHE",
          "AUROTRONE_GATEWAY_SERVICE_PID",
          "AUROTRONE_SERVICE_MARKER",
          "AUROTRONE_SERVICE_KIND",
          "AUROTRONE_UPDATE_RUN_ID",
          "AUROTRONE_UPDATE_RUN_HANDOFF",
          "AUROTRONE_CONTROL_PLANE_UPDATE_SENTINEL_META",
          "AUROTRONE_UPDATE_POST_CORE",
          "AUROTRONE_UPDATE_POST_CORE_CHANNEL",
          "AUROTRONE_UPDATE_POST_CORE_RESULT_PATH",
          "AUROTRONE_UPDATE_POST_CORE_INSTALL_RECORDS_PATH",
          "AUROTRONE_UPDATE_POST_CORE_STARTED_AT_MS",
          "AUROTRONE_UPDATE_POST_CORE_REQUESTED_CHANNEL",
          "AUROTRONE_UPDATE_POST_CORE_SOURCE_CONFIG_PATH",
          "AUROTRONE_DIAGNOSTICS_TIMELINE_PATH",
        ]) {
          env[key] = undefined;
        }
        Object.assign(env, {
          AUROTRONE_HOME: home,
          AUROTRONE_STATE_DIR: state,
          AUROTRONE_CONFIG_PATH: path.join(state, "aurotrone.json"),
          TMPDIR: tmp,
          TMP: tmp,
          TEMP: tmp,
          NODE_DISABLE_COMPILE_CACHE: "1",
        });
        const stage = await stagePackageInstallUpdate({ ...params, installEnv: env });
        return await withUpdateInitializationCleanup(
          async () => {
            assertWorkspace();
            const manifest: unknown = JSON.parse(
              await fs.readFile(path.join(stage.root, "package.json"), "utf8"),
            );
            assertWorkspace();
            return await use({ stage, manifest });
          },
          () => stage.close(),
        );
      } catch (error) {
        retainWorkspace = hasCommandProcessCleanupError(error);
        throw error;
      }
    },
    async () => {
      if (retainWorkspace) {
        return;
      }
      await removePathWithinRoot({
        rootDir: root,
        relativePath: path.basename(home),
        recursive: true,
        symlinks: "unlink",
        assertBeforeMutation: () => {
          assertRoot();
          if (fsSync.lstatSync(home, { bigint: true, throwIfNoEntry: false })) {
            assertDirectoryIdentitySync(home, homeIdentity);
          }
        },
      });
    },
  );
}

function readFreshUpdateArtifactMetadata(manifest: unknown) {
  if (
    !isRecord(manifest) ||
    typeof manifest.version !== "string" ||
    !validSemver(manifest.version)
  ) {
    return { failure: createUpdatePreflightFailure("target-version-resolution") };
  }
  const schemas = isRecord(manifest.aurotrone)
    ? parseAurotroneSchemaVersions(manifest.aurotrone.schemaVersions)
    : undefined;
  if (!schemas) {
    return { failure: createUpdatePreflightFailure("target-schema-metadata") };
  }
  return {
    version: manifest.version,
    schemaVersions: schemas,
    nodeEngine:
      isRecord(manifest.engines) && typeof manifest.engines.node === "string"
        ? manifest.engines.node
        : null,
  };
}

export async function runFreshUpdateArtifact(
  params: {
    initialization: ArtifactInitialization;
    stageParams: (presentation: ReturnType<typeof createUpdateProgress>) => StageParams;
    json: boolean;
  },
  run: () => Promise<void>,
): Promise<void> {
  const presentation = createUpdateProgress(!params.json);
  const { initialization } = params;
  const { target } = initialization;
  try {
    return await withPrivateStagedPackageInstall(
      params.stageParams(presentation),
      async ({ stage, manifest }) => {
        initialization.stagedPackage = stage;
        const metadata = readFreshUpdateArtifactMetadata(manifest);
        if (metadata.failure) {
          return await target.refuseUpdate(
            "target-metadata-preflight",
            metadata.failure.message,
            metadata.failure.failureFacts,
          );
        }
        const comparison = compareSemverStrings(target.currentVersion, metadata.version);
        target.downgradeRisk = comparison !== null && comparison > 0;
        target.packageAlreadyCurrent = false;
        target.targetVersion = metadata.version;
        target.packageTargetSchemaVersions = metadata.schemaVersions;
        target.packageRuntimeTarget = {
          version: metadata.version,
          nodeEngine: metadata.nodeEngine,
        };
        return await run();
      },
    );
  } finally {
    presentation.dispose();
  }
}
