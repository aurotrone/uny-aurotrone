import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isCurrentProcessInsideLaunchdService,
  isCurrentProcessLaunchdServiceLabel,
} from "./launchd-current-service.js";

describe("isCurrentProcessLaunchdServiceLabel", () => {
  it("falls back to Aurotrone service markers when XPC_SERVICE_NAME is inherited", () => {
    expect(
      isCurrentProcessLaunchdServiceLabel("ai.aurotrone.gateway", {
        XPC_SERVICE_NAME: "0",
        AUROTRONE_SERVICE_MARKER: "aurotrone",
        AUROTRONE_SERVICE_KIND: "gateway",
        AUROTRONE_LAUNCHD_LABEL: "ai.aurotrone.gateway",
      }),
    ).toBe(true);
  });

  it("does not treat the configured label alone as current service identity", () => {
    expect(
      isCurrentProcessLaunchdServiceLabel("ai.aurotrone.gateway", {
        AUROTRONE_LAUNCHD_LABEL: "ai.aurotrone.gateway",
      }),
    ).toBe(false);
  });
});

const probe = vi.hoisted(() => vi.fn());
const membership = vi.hoisted(() => vi.fn());
vi.mock("./service-process-membership.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./service-process-membership.js")>()),
  inspectServiceProcessMembershipSync: membership,
}));
const ancestors = vi.hoisted(() => vi.fn<() => Set<number>>());
vi.mock("../infra/restart-stale-pids.js", () => ({ getSelfAndAncestorPidsSync: ancestors }));
vi.mock("./launchd-runtime.js", () => ({
  probeLaunchAgentState: probe,
  resolveLaunchAgentGuiDomain: () => "gui/501",
}));

describe("launchd membership with unavailable process evidence", () => {
  beforeEach(() => {
    probe.mockReset();
    ancestors.mockReset();
    membership.mockReset().mockReturnValue("absent");
  });
  it.each([
    { pids: [900, 901], inside: undefined },
    { pids: [900, 901, 1], inside: false },
    { pids: [900, 901, 4242], inside: true },
  ])("keeps partial ancestry conservative: $pids", async ({ pids, inside }) => {
    probe.mockResolvedValue({ state: "running", runtime: { pid: 4242 } });
    ancestors.mockReturnValue(new Set(pids));
    const inspection = isCurrentProcessInsideLaunchdService("ai.aurotrone.gateway");
    if (inside === undefined) {
      await expect(inspection).rejects.toMatchObject({ reason: "service-ancestry-unverified" });
    } else {
      await expect(inspection).resolves.toBe(inside);
    }
  });
  it.each([{ state: "running", runtime: {} }])(
    "preserves managed-wrapper protection when launchd reports %j",
    async (result) => {
      probe.mockResolvedValue(result);
      await expect(
        isCurrentProcessInsideLaunchdService("ai.aurotrone.gateway"),
      ).rejects.toMatchObject({
        reason: "service-membership-unverified",
      });
    },
  );
});
