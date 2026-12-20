import { expect, it } from "vitest";
import {
  defaultControlUiFeatureMethods,
  installMockGateway,
} from "../test-helpers/control-ui-e2e.ts";
import { navigationDrawerToggle } from "../test-helpers/control-ui-navigation.ts";
import {
  createControlUiE2eContextOptions,
  createControlUiE2eSuite,
} from "./control-ui-e2e-suite.test-support.ts";

const suite = createControlUiE2eSuite({ name: "Aurotrone ID device approval" });

suite.define(() => {
  it.each([
    { channel: "local_operator", width: 1280 },
    { channel: "tunnel", width: 400 },
  ])(
    "approves a new owner device over $channel without a legacy link",
    async ({ channel, width }) => {
      await suite.withPage(
        { ...createControlUiE2eContextOptions(), viewport: { width, height: 720 } },
        async ({ page }) => {
          const local = channel === "local_operator";
          const device = {
            operationId: "synthetic-operation",
            role: "owner",
            code: "ABCD-2345",
            expiresAtMs: Date.now() + 120_000,
          };
          let ready = false;
          const approvals: unknown[] = [];
          await installMockGateway(
            page,
            {
              aurotroneIdEnabled: true,
              featureMethods: [
                ...defaultControlUiFeatureMethods,
                "aurotroneId.status",
                "aurotroneId.authority",
                "aurotroneId.reset",
                "aurotroneId.enrollment.pending",
                "aurotroneId.enrollment.approve",
              ],
              methodResponses: {
                "aurotroneId.status": {
                  channel,
                  status: { state: "on" },
                  link: { linked: false },
                  owner: local,
                  connection: { kind: local ? "local" : "none" },
                  services: { clientId: "control-ui" },
                  accountSignIn: local ? "popup" : null,
                  remoteAccessSetup: local ? "local" : null,
                },
                "aurotroneId.reset": { state: "idle" },
              },
            },
            {
              requestHandlers: {
                "aurotroneId.enrollment.pending": async () => ({ pending: ready ? device : null }),
                "aurotroneId.enrollment.approve": async (params) => {
                  approvals.push(params);
                  return { ok: true };
                },
              },
            },
          );
          await page.goto(new URL("new", suite.server.baseUrl).href);
          await page.waitForFunction(() => window.aurotroneControlUi?.snapshot().ready);
          if (width === 400) {
            await navigationDrawerToggle(page).click();
          }
          await page.locator("aurotrone-app-sidebar:visible .sidebar-identity-card").click();
          const entry = page.locator('[data-value="aurotrone-id:enroll"]');
          await entry.waitFor();
          expect(await page.locator('[data-value="aurotrone-id:reset"]').isVisible()).toBe(local);
          await entry.click();
          const dialog = page.getByRole("dialog", { name: "Approve another device" });
          await dialog.getByText("No device is waiting", { exact: false }).waitFor();
          ready = true;
          await dialog.getByRole("button", { name: "Refresh" }).click();
          await dialog.getByText(device.code).waitFor();
          await dialog.getByText("Owner access", { exact: true }).waitFor();
          const approve = dialog.getByRole("button", { name: "Approve device", exact: true });
          expect(await approve.isDisabled()).toBe(true);
          expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
          expect(
            await approve.evaluate(
              (node) => node.getBoundingClientRect().bottom <= window.innerHeight,
            ),
          ).toBe(true);
          if (process.env.AUROTRONE_UI_E2E_ARTIFACT_DIR) {
            await page.screenshot({
              path: `${suite.artifactDir}/${width}-approval.png`,
              animations: "disabled",
            });
          }
          await dialog.getByRole("checkbox", { name: /same code/ }).check();
          await approve.click();
          await dialog.getByText("Device approved", { exact: false }).waitFor();
          expect(approvals).toEqual([{ operationId: device.operationId, code: device.code }]);
          await dialog.getByRole("button", { name: "Close", exact: true }).click();
          await dialog.waitFor({ state: "hidden" });
        },
      );
    },
  );
});
