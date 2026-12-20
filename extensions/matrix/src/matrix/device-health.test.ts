import { describe, expect, it } from "vitest";
import { listStaleAurotroneMatrixDevices } from "./device-health.js";

describe("matrix device health", () => {
  it("summarizes stale Aurotrone-managed devices separately from the current device", () => {
    const devices = [
      {
        deviceId: "du314Zpw3A",
        displayName: "Aurotrone Gateway",
        current: true,
      },
      {
        deviceId: "BritdXC6iL",
        displayName: "Aurotrone Gateway",
        current: false,
      },
      {
        deviceId: "G6NJU9cTgs",
        displayName: "Aurotrone Debug",
        current: false,
      },
      {
        deviceId: "phone123",
        displayName: "Element iPhone",
        current: false,
      },
      { deviceId: "unnamed", displayName: null, current: false },
    ];

    expect(listStaleAurotroneMatrixDevices(devices)).toEqual([devices[1], devices[2]]);
  });
});
