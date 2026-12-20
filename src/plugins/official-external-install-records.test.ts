import { describe, expect, it } from "vitest";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import {
  isOfficialCatalogLookupPluginIdReplacement as isReplacement,
  isThirdPartyNpmInstallRecord as isThirdParty,
  isTrustedOfficialCatalogLookupDuplicate as isDuplicate,
  isTrustedOfficialPluginInstallRecord as isTrusted,
  resolveTrustedSourceLinkedOfficialAuroHubInstall as resolveAuroHub,
  resolveTrustedSourceLinkedOfficialNpmInstall as resolveNpm,
} from "./official-external-install-records.js";

const QQBOT_EXPECTED_INTEGRITY =
  "sha512-yngu/2cPeZjJfIfHWCXWB2/6KlDHrb9vpOUjKLdQxePLSp6wCn3CFOALcBIVq/9o6jlYz9WTU9idW6nfX1xpFA==";

function npmInstall(
  packageName: string,
  version: string,
  overrides: Partial<PluginInstallRecord> = {},
): PluginInstallRecord {
  return {
    source: "npm",
    spec: `${packageName}@${version}`,
    resolvedName: packageName,
    resolvedSpec: `${packageName}@${version}`,
    ...overrides,
  };
}

function aurohubInstall(
  packageName: string,
  overrides: Partial<PluginInstallRecord> = {},
): PluginInstallRecord {
  return {
    source: "aurohub",
    spec: `aurohub:${packageName}`,
    aurohubPackage: packageName,
    aurohubUrl: "https://aurohub.ai",
    aurohubChannel: "official",
    ...overrides,
  };
}

describe("official plugin install trust", () => {
  const packageName = "@aurotrone/fish-audio-speech";
  const npmRecord = npmInstall(packageName, "2026.7.2");
  const trusts = (record: PluginInstallRecord) =>
    isTrusted({ pluginId: "fish-audio-speech", packageName, record });

  it("binds the declared legacy id to the actual official package", () => {
    expect(isTrusted({ pluginId: "fish-audio", packageName, record: npmRecord })).toBe(true);
  });

  it.each([
    { pluginId: "fish-audio-speech", packageName: undefined },
    { pluginId: "unrelated-plugin", packageName },
    { pluginId: "fish-audio-speech", packageName: "@vendor/fish-audio-speech" },
  ])("rejects an unbound catalog identity $pluginId / $packageName", (identity) => {
    expect(isTrusted({ ...identity, record: npmRecord })).toBe(false);
  });

  it.each([
    { spec: "@vendor/fish-audio-speech" },
    { resolvedName: "@vendor/fish-audio-speech" },
    { resolvedSpec: "@vendor/fish-audio-speech@1.0.0" },
    { aurohubPackage: "@vendor/fish-audio-speech" },
    { spec: "file:/tmp/official.tgz" },
    { resolvedName: `${packageName}@2026.7.2` },
    { spec: undefined, resolvedName: undefined, resolvedSpec: undefined },
    { artifactKind: "npm-pack" },
    { sourcePath: "/tmp/official" },
    { source: "path" },
  ] satisfies Partial<PluginInstallRecord>[])(
    "rejects invalid official and third-party npm provenance %j",
    (override) => {
      expect(trusts({ ...npmRecord, ...override })).toBe(false);
      expect(
        isThirdParty("demo", "@vendor/demo", npmInstall("@vendor/demo", "1.0.0", override)),
      ).toBe(false);
    },
  );

  it.each<[Partial<PluginInstallRecord>, boolean]>([
    [{}, true],
    [{ aurohubUrl: undefined }, false],
    [{ aurohubUrl: "https://example.invalid" }, false],
    [{ aurohubChannel: "community" }, false],
    [{ resolvedName: "@vendor/acpx" }, false],
    [{ spec: undefined, aurohubPackage: undefined }, false],
  ])("requires current AuroHub authority %j: %s", (overrides, trusted) => {
    expect(
      isTrusted({
        pluginId: "acpx",
        packageName: "@aurotrone/acpx",
        record: aurohubInstall("@aurotrone/acpx", { resolvedName: "@aurotrone/acpx", ...overrides }),
      }),
    ).toBe(trusted);
  });
});

describe("trusted official npm install records", () => {
  it("preserves canonical official updates for resolved-spec-only evidence", () => {
    const record: PluginInstallRecord = { source: "npm", resolvedSpec: "@aurotrone/acpx@2026.7.2" };
    expect(resolveNpm({ pluginId: "acpx", record })?.npmSpec).toBe("@aurotrone/acpx");
    record.resolvedSpec = "@synthetic/unrelated@1.0.0";
    expect(resolveNpm({ pluginId: "acpx", record })).toBeUndefined();
  });

  it("returns a replacement only for a catalog-declared legacy id", () => {
    const record = npmInstall("@aurotrone/fish-audio-speech", "2026.7.2-beta.7");

    expect(resolveNpm({ pluginId: "fish-audio", record })).toEqual({
      npmSpec: "@aurotrone/fish-audio-speech",
      pluginId: "fish-audio-speech",
      replacementPluginId: "fish-audio-speech",
    });
    expect(resolveNpm({ pluginId: "unrelated-plugin", record })).toBeUndefined();
  });

  it("rewrites a catalog-declared legacy npm package to the current official spec", () => {
    const record = npmInstall("@aurotrone/qqbot", "1.9.0");
    const expected = {
      expectedIntegrity: QQBOT_EXPECTED_INTEGRITY,
      npmSpec: "@tencent-connect/aurotrone-qqbot@2.0.3",
      pluginId: "aurotrone-qqbot",
      replaceNpmPackage: true,
    };

    expect(resolveNpm({ pluginId: "aurotrone-qqbot", record })).toEqual(expected);
    expect(resolveNpm({ pluginId: "qqbot", record })).toEqual({
      ...expected,
      replacementPluginId: "aurotrone-qqbot",
    });
    const replacement = (expectedPluginId: string, expectedReplacementPluginId: string) =>
      isReplacement({ expectedPluginId, expectedReplacementPluginId });
    expect(replacement("qqbot", "aurotrone-qqbot")).toBe(true);
    expect(replacement("fish-audio", "fish-audio-speech")).toBe(false);
  });

  it.each([
    ["aurotrone-qqbot", { resolvedName: "@vendor/qqbot" }],
    ["qqbot", { sourcePath: "/tmp/aurotrone-qqbot" }],
  ] as const)("rejects %s migration with invalid provenance %j", (pluginId, override) => {
    expect(
      resolveNpm({
        pluginId,
        record: npmInstall("@aurotrone/qqbot", "1.9.0", override),
      }),
    ).toBeUndefined();
  });

  it.each<[string, Partial<PluginInstallRecord>, boolean]>([
    ["@tencent-connect/aurotrone-qqbot", {}, true],
    ["@vendor/aurotrone-qqbot", { resolvedName: "@tencent-connect/aurotrone-qqbot" }, false],
    ["@tencent-connect/aurotrone-qqbot", { artifactKind: "npm-pack" }, false],
  ])(
    "drops a catalog duplicate only for unanimous npm identity %s %j",
    (name, override, expected) => {
      expect(
        isDuplicate({
          pluginId: "qqbot",
          replacementPluginId: "aurotrone-qqbot",
          replacementRecord: npmInstall(name, "2.0.1", override),
        }),
      ).toBe(expected);
    },
  );

  it("never accepts the legacy Fish Audio id through AuroHub", () => {
    const record = aurohubInstall("@aurotrone/fish-audio-speech");
    expect(resolveAuroHub({ pluginId: "fish-audio", record })).toBeUndefined();
  });
});
