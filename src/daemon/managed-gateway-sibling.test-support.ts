import path from "node:path";
import { vi } from "vitest";
import * as inspect from "./inspect.js";
import * as service from "./service.js";

export function mockSiblingSystemdGateway(params: { prefix: string; unitDir: string }) {
  const sibling = { live: true };
  const units: Record<string, { profile: string; entrypoint: string; live: () => boolean }> = {
    "aurotrone-gateway.service": {
      profile: "default",
      entrypoint: path.join(params.prefix, "aurotrone-launcher.mjs"),
      live: () => true,
    },
    "aurotrone-gateway-sibling.service": {
      profile: "sibling",
      entrypoint: path.join(params.prefix, "aurotrone", "dist", "index.js"),
      live: () => sibling.live,
    },
  };
  vi.spyOn(inspect, "listManagedAurotroneGatewayServices").mockResolvedValue({
    services: Object.keys(units).map((label) => ({
      platform: "linux" as const,
      label,
      detail: label,
      scope: "user" as const,
      sourcePath: path.join(params.unitDir, label),
    })),
    errors: [],
  });
  const read = service.readGatewayServiceState;
  vi.spyOn(service, "readGatewayServiceState").mockImplementation(async (gateway, input) => {
    const unitPath = input?.systemdReadTarget?.unitPath;
    const unit = unitPath ? units[path.basename(unitPath)] : undefined;
    if (!unit) {
      return await read(gateway, input);
    }
    const { profile, entrypoint, live } = unit;
    return {
      installed: true,
      loadState: { status: "loaded" },
      running: live(),
      env: input?.env ?? {},
      command: {
        programArguments: [process.execPath, entrypoint, "gateway"],
        environment: { AUROTRONE_PROFILE: profile },
        sourcePath: unitPath,
      },
      runtime: { status: live() ? "running" : "stopped" },
    };
  });
  return sibling;
}
