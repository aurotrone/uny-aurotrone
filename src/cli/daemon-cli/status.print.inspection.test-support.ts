import { expect, it, vi } from "vitest";
import type { ExtraGatewayService } from "../../daemon/inspect.js";
import { printDaemonStatus } from "./status.print.js";

export function registerServiceInspectionHintTests(params: {
  renderHints: {
    mockImplementation(renderer: (services: readonly ExtraGatewayService[]) => string[]): unknown;
  };
  output: () => string;
  errors: () => string;
  jsonValue: () => unknown;
}) {
  it.each([
    {
      platform: "linux",
      scope: "user",
      label: "aurotrone.service",
      detail: "unit: /home/test/.config/systemd/user/aurotrone.service",
      hints: [
        "systemctl --user status -- aurotrone.service",
        "systemctl --user cat -- aurotrone.service",
      ],
    },
    {
      platform: "win32",
      scope: "system",
      label: "\\Aurotrone Node",
      detail: "task: \\Aurotrone Node",
      hints: ['schtasks /Query /TN "\\Aurotrone Node" /V /FO LIST'],
    },
  ] satisfies Array<ExtraGatewayService & { hints: string[] }>)(
    "requires inspection for a detected $scope $platform service",
    async ({ hints, ...service }) => {
      const { renderGatewayServiceCleanupHints } =
        await vi.importActual<typeof import("../../daemon/inspect.js")>("../../daemon/inspect.js");
      params.renderHints.mockImplementation(renderGatewayServiceCleanupHints);

      printDaemonStatus(
        {
          service: {
            label: service.platform === "linux" ? "systemd" : "Scheduled Task",
            loaded: null,
            loadState: { status: "unknown", detail: "ownership not verified" },
            loadedText: "enabled",
            notLoadedText: "disabled",
          },
          extraServices: [service],
        },
        { json: false, deep: true },
      );

      const output = params.output();
      expect(output).toContain(service.label);
      expect(output).not.toContain("disable --now");
      expect(output).not.toContain("rm ");
      expect(output).not.toContain("/Delete");
      for (const hint of hints) {
        expect(output).toContain(`Inspection hint: ${hint}`);
      }
    },
  );

  it("prints query-only recovery guidance and sanitizes human inspection errors", async () => {
    const { renderGatewayServiceCleanupHints } =
      await vi.importActual<typeof import("../../daemon/inspect.js")>("../../daemon/inspect.js");
    params.renderHints.mockImplementation(renderGatewayServiceCleanupHints);
    const label = "\\Aurotrone Gateway Example";
    const status = {
      service: {
        label: "Scheduled Task",
        loaded: null,
        loadState: { status: "unknown", detail: "ownership not verified" },
        loadedText: "enabled",
        notLoadedText: "disabled",
      },
      extraServices: [
        {
          platform: "win32",
          scope: "system",
          label,
          detail: "missing recovery launcher: C:\\missing\\aurotrone-gateway-recovery.exe",
        },
      ],
      extraServiceInspectionErrors: [
        {
          source: "\\Aurotrone Gateway Unreadable\u001b[0m",
          message: "Gateway recovery launcher could not be inspected.\n",
        },
      ],
    } as Parameters<typeof printDaemonStatus>[0];
    printDaemonStatus(status, { json: false, deep: true });

    const output = params.output();
    expect(output).toContain(`Inspection hint: schtasks /Query /TN "${label}" /V /FO LIST`);
    expect(output).not.toContain("/Delete");
    expect(params.errors()).toContain("Gateway service inspection failed:");
    expect(params.errors()).toContain(
      "- \\Aurotrone Gateway Unreadable: Gateway recovery launcher could not be inspected.\\n",
    );
    expect(params.errors()).not.toContain("\u001b");

    printDaemonStatus(status, { json: true, deep: true });
    expect(params.jsonValue()).toMatchObject({
      extraServiceInspectionErrors: status.extraServiceInspectionErrors,
    });
  });
}
