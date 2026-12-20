import { expect, it } from "vitest";
import { buildGatewayRuntimeHints } from "./doctor-format.js";

it.each([
  [
    "win32",
    { status: "stopped", state: "Disabled" },
    ["aurotrone --profile work gateway start", "aurotrone --profile work doctor --fix"],
  ],
  [
    "darwin",
    { status: "unknown", missingGuiSession: true },
    ["logged-in macOS GUI session", "aurotrone --profile work gateway restart"],
  ],
] as const)("renders %s recovery for the selected profile", async (platform, runtime, expected) => {
  const hints = (
    await buildGatewayRuntimeHints(runtime, {
      platform,
      env: { AUROTRONE_PROFILE: "work" },
    })
  ).join("\n");
  for (const text of expected) {
    expect(hints).toContain(text);
  }
  expect(hints).not.toContain("likely exited immediately");
});

it.each(["user", "system"] as const)("inspects the %s systemd cgroup", async (scope) => {
  const systemd = {
    scope,
    unit: "aurotrone-gateway.service",
    killMode: "process",
    tasksCurrent: 807,
    memoryCurrent: 11_918_534_246,
  };
  const hints = (
    await buildGatewayRuntimeHints({ status: "running", systemd }, { platform: "linux", env: {} })
  ).join("\n");
  expect(hints).toContain("cgroup hygiene: KillMode=process, tasks=807, memory=11.1GiB");
  expect(hints).toContain(`systemctl --${scope} show aurotrone-gateway.service`);
  expect(hints).toContain(
    `systemd-cgls ${scope === "system" ? "--unit" : "--user-unit"} aurotrone-gateway.service`,
  );
  expect(hints).toContain("aurotrone gateway restart");
});

it.each([
  [
    { status: "stopped", systemd: { scope: "system", unit: "aurotrone.service" } },
    {},
    ["journalctl --system -u aurotrone.service -n 200 --no-pager"],
    "journalctl --user",
  ],
  [
    { status: "unknown", detail: "System has not been booted with systemd as init system" },
    { WSL_DISTRO_NAME: "Ubuntu" },
    ["[boot]\\nsystemd=true", "wsl --shutdown", "systemctl --user status"],
    "systemd user services are unavailable",
  ],
  [
    {
      status: "unknown",
      detail: "service runtime inspection failed; retry with aurotrone status --deep",
      inspectionFailure: {
        code: "service-runtime-inspection-failed",
        detail: "systemctl --user unavailable: Failed to connect to bus",
      },
    },
    {},
    ["systemd user services are unavailable"],
    undefined,
  ],
  [
    {
      status: "stopped",
      state: "failed",
      systemd: { result: "exit-code", nRestarts: 5, startLimitBurst: 5 },
    },
    {},
    ["systemd stopped restarting", "aurotrone gateway restart"],
    "likely exited immediately",
  ],
] as const)("renders Linux recovery for %j", async (runtime, env, expected, excluded) => {
  const hints = (await buildGatewayRuntimeHints(runtime, { platform: "linux", env })).join("\n");
  for (const text of expected) {
    expect(hints).toContain(text);
  }
  if (excluded) {
    expect(hints).not.toContain(excluded);
  }
});
