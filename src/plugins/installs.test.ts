import { expect, it } from "vitest";
import { recordPluginInstall, resolveNpmInstallRecordSpec } from "./installs.js";

const name = "@aurotrone/codex";
const version = "2026.5.30-beta.1";
const exactSpec = `${name}@${version}`;
const pinnedSpec = (requestedSpec: string, resolvedSpec: string) =>
  resolveNpmInstallRecordSpec({
    requestedSpec,
    resolution: { name, version, resolvedSpec },
    pinResolvedRegistrySpec: true,
  });
const previousInstallPath = "/tmp/aurotrone/npm/projects/alpha-v1/node_modules/alpha";
const nextInstallPath = "/tmp/aurotrone/npm/projects/alpha-v2/node_modules/alpha";
const adjacentPath = "/tmp/aurotrone/npm/projects/beta/node_modules/beta";
const npmInstall = (installPath: string, spec = "alpha@1.0.0") => ({
  source: "npm" as const,
  spec,
  installPath,
});

it.each([
  [name, exactSpec, exactSpec],
  [name, `${name}@beta`, name],
  ["file:codex.tgz", "file:codex.tgz", "file:codex.tgz"],
])("pins %s only to an exact registry resolution (%s)", (requested, resolved, expected) => {
  expect(pinnedSpec(requested, resolved)).toBe(expected);
});

it("clears stale AuroHub trust metadata when a later install omits it", () => {
  const identity = {
    pluginId: "demo",
    source: "aurohub" as const,
    installPath: "/tmp/aurotrone/plugins/demo",
    aurohubUrl: "https://aurohub.ai",
    aurohubPackage: "demo",
    aurohubFamily: "code-plugin" as const,
  };
  const existing = recordPluginInstall(
    {},
    {
      ...identity,
      spec: "aurohub:demo@1.0.0",
      aurohubTrustDisposition: "review-required",
      aurohubTrustScanStatus: "suspicious",
      aurohubTrustReasons: ["payload_strings"],
      aurohubTrustPending: true,
      aurohubTrustCheckedAt: "2026-05-14T18:00:00.000Z",
      aurohubTrustAcknowledgedAt: "2026-05-14T18:00:03.000Z",
    },
  );

  const update = {
    spec: "aurohub:demo@1.1.0",
    aurohubTrustDisposition: "clean" as const,
    aurohubTrustCheckedAt: "2026-05-15T00:00:00.000Z",
    installedAt: "2026-05-15T00:00:03.000Z",
  };
  const next = recordPluginInstall(existing, { ...identity, ...update });
  const { pluginId: _pluginId, ...recordIdentity } = identity;
  expect(next.plugins?.installs?.demo).toEqual({ ...recordIdentity, ...update });
});

it.each([
  {
    name: "moves the prior slot without moving custom children",
    paths: [`${previousInstallPath}/custom-child`, previousInstallPath, adjacentPath],
    expected: [`${previousInstallPath}/custom-child`, nextInstallPath, adjacentPath],
  },
  {
    name: "preserves the replacement slot and removes stale duplicates",
    paths: [nextInstallPath, adjacentPath, previousInstallPath, nextInstallPath],
    expected: [nextInstallPath, adjacentPath],
  },
])("$name on same-version reinstall", ({ paths, expected }) => {
  const existing = {
    plugins: {
      load: { paths },
      installs: {
        alpha: npmInstall(previousInstallPath),
        beta: npmInstall(adjacentPath, "beta@1.0.0"),
      },
    },
  };

  const next = recordPluginInstall(existing, {
    pluginId: "alpha",
    ...npmInstall(nextInstallPath),
  });

  expect(next.plugins?.load?.paths).toEqual(expected);
  expect(next.plugins?.installs?.beta).toBe(existing.plugins.installs.beta);
});
