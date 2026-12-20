import { expect, it } from "vitest";
import {
  resolveGatewayNativeServiceIdentityConflict,
  resolveGatewayProfileSuffix,
  resolveGatewayServiceDescription,
  resolveGatewaySystemdServiceNameCandidates,
  resolveNodeServiceIdentityEnvironment,
} from "./constants.js";

it.each([
  [undefined, "ai.aurotrone.node", "aurotrone-node", "Aurotrone Node", "node"],
  ["default", "ai.aurotrone.node", "aurotrone-node", "Aurotrone Node", "node"],
  ["work", "ai.aurotrone.node.work", "aurotrone-node-work", "Aurotrone Node (work)", "node-work"],
])("scopes node service identities to profile %s", (profile, launchd, systemd, windows, log) => {
  expect(resolveNodeServiceIdentityEnvironment({ AUROTRONE_PROFILE: profile })).toMatchObject({
    AUROTRONE_LAUNCHD_LABEL: launchd,
    AUROTRONE_SYSTEMD_UNIT: systemd,
    AUROTRONE_WINDOWS_TASK_NAME: windows,
    AUROTRONE_LOG_PREFIX: log,
  });
});

it.each([
  [undefined, ["aurotrone-gateway", "aurotrone"]],
  ["default", ["aurotrone-gateway", "aurotrone"]],
  ["lisa", ["aurotrone-gateway-lisa", "aurotrone-lisa"]],
  ["node", ["aurotrone-gateway-node"]],
  ["gateway", ["aurotrone-gateway-gateway"]],
  ["gateway-lisa", ["aurotrone-gateway-gateway-lisa"]],
] as const)("resolves canonical and unambiguous legacy candidates for %s", (profile, expected) => {
  expect(resolveGatewaySystemdServiceNameCandidates(profile)).toEqual(expected);
});

it.each([
  ["darwin", "AUROTRONE_LAUNCHD_LABEL", "ai.aurotrone.gateway"],
  ["linux", "AUROTRONE_SYSTEMD_UNIT", "aurotrone-gateway.service"],
  ["win32", "AUROTRONE_WINDOWS_TASK_NAME", "\\Aurotrone Gateway (other)"],
] as const)("rejects %s identity overrides for named profiles", (platform, envKey, value) => {
  expect(
    resolveGatewayNativeServiceIdentityConflict(
      { AUROTRONE_PROFILE: "work", [envKey]: value },
      platform,
    ),
  ).toMatchObject({ envKey });
});

it.each([
  ["linux", { AUROTRONE_PROFILE: "work", AUROTRONE_SYSTEMD_UNIT: "aurotrone-gateway-work" }],
  ["linux", { AUROTRONE_SYSTEMD_UNIT: "custom-gateway.service" }],
  ["win32", { AUROTRONE_PROFILE: "work", AUROTRONE_WINDOWS_TASK_NAME: "Aurotrone Gateway (work)" }],
] as const)("accepts canonical or default-profile %s identities: %j", (platform, env) => {
  expect(resolveGatewayNativeServiceIdentityConflict(env, platform)).toBeNull();
});

it("trims whitespace from profile suffixes", () => {
  expect(resolveGatewayProfileSuffix("  staging  ")).toBe("-staging");
});

it.each([
  [{ AUROTRONE_PROFILE: "work" }, "Aurotrone Gateway (profile: work)"],
  [{ AUROTRONE_SERVICE_VERSION: "2026.1.10" }, "Aurotrone Gateway"],
] as const)(
  "describes the service using profile, not legacy version metadata: %j",
  (env, expected) => {
    expect(resolveGatewayServiceDescription({ env })).toBe(expected);
  },
);
