import { expect, it } from "vitest";
import { detectGatewayRespawnSupervisor, detectRespawnSupervisor } from "./supervisor-markers.js";

const service = { AUROTRONE_SERVICE_MARKER: " aurotrone ", AUROTRONE_SERVICE_KIND: " gateway " };
const worker = { ...service, AUROTRONE_SERVICE_KIND: "worker" };
const foreign = { ...service, AUROTRONE_SERVICE_MARKER: "other" };
const macApp = { XPC_SERVICE_NAME: "ai.aurotrone.mac" };
type Case = [
  NodeJS.Platform,
  NodeJS.ProcessEnv,
  ReturnType<typeof detectRespawnSupervisor>,
  boolean?,
];

it.each<Case>([
  ["darwin", { AUROTRONE_LAUNCHD_LABEL: " ai.aurotrone.gateway " }, "launchd"],
  ["darwin", { AUROTRONE_LAUNCHD_LABEL: "   " }, null],
  ["darwin", { LAUNCH_JOB_LABEL: "ai.aurotrone.gateway" }, "launchd"],
  ["darwin", { XPC_SERVICE_NAME: "ai.aurotrone.gateway" }, "launchd"],
  ["darwin", { LAUNCH_JOB_NAME: "ai.aurotrone.work", AUROTRONE_PROFILE: "work" }, "launchd"],
  ["darwin", { LAUNCH_JOB_LABEL: "ai.aurotrone.mac" }, null],
  ["darwin", macApp, null],
  ["linux", service, null],
  ["linux", service, "systemd", true],
  ["linux", worker, null, true],
  ["linux", foreign, null, true],
  ["win32", { AUROTRONE_WINDOWS_TASK_NAME: "Aurotrone Gateway" }, "schtasks"],
  ["win32", service, "schtasks"],
  ["win32", worker, null],
  ["win32", foreign, null],
  ["freebsd", { LAUNCH_JOB_LABEL: "ai.aurotrone.gateway" }, null],
])("detects %s supervisor from %j", (platform, env, expected, optIn = false) => {
  expect(
    detectRespawnSupervisor(env, platform, {
      includeLinuxAurotroneGatewayServiceMarker: optIn,
    }),
  ).toBe(expected);
});

it("keeps external ownership separate from native supervisor detection", () => {
  const env = {
    AUROTRONE_SUPERVISOR_MODE: "external",
    AUROTRONE_LAUNCHD_LABEL: "ai.aurotrone.gateway",
  };

  expect(detectGatewayRespawnSupervisor(env, "darwin")).toBe("external");
  expect(detectRespawnSupervisor(env, "darwin")).toBe("launchd");
});
