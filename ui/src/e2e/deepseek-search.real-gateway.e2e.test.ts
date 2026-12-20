import path from "node:path";
import { expect, it } from "vitest";
import type { AurotroneTestInstance } from "../../../test/helpers/aurotrone-test-instance.ts";
import { pathForRoute } from "../app-route-paths.ts";

const live = process.env.AUROTRONE_DEEPSEEK_UI_LIVE === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
if (!live) {
  it.skip("DeepSeek real-Gateway browser proof requires AUROTRONE_DEEPSEEK_UI_LIVE=1 and DEEPSEEK_API_KEY", () => {});
} else {
  const [
    { createAurotroneTestInstance },
    { runQaGatewayFixture },
    { waitForControlUiGatewayReady },
    { createControlUiE2eSuite },
  ] = await Promise.all([
    import("../../../test/helpers/aurotrone-test-instance.ts"),
    import("../../../test/helpers/qa-gateway-cleanup.ts"),
    import("../test-helpers/control-ui-e2e-readiness.ts"),
    import("./control-ui-e2e-suite.test-support.ts"),
  ]);
  let owner: AurotroneTestInstance;
  const profile = "deepseek-ui-proof";
  const suite = createControlUiE2eSuite({
    name: "DeepSeek search settings with a real Gateway",
    startServerBeforeBrowser: true,
    async startServer() {
      const candidate = process.env.AUROTRONE_DEEPSEEK_UI_PACKAGE?.trim();
      if (!candidate) {
        throw new Error("Pack the candidate and set AUROTRONE_DEEPSEEK_UI_PACKAGE to its tarball.");
      }
      owner = await createAurotroneTestInstance({
        name: profile,
        entrypoint: ["dist/index.js", "--profile", profile],
        env: { AUROTRONE_PROFILE: profile, AUROTRONE_TEST_MINIMAL_GATEWAY: "0" },
        config: {
          gateway: { controlUi: { enabled: true } },
          agents: {
            defaults: { model: "deepseek/deepseek-v4-flash" },
            entries: { main: {} },
          },
          models: { catalogRefresh: { enabled: false } },
          tools: { web: { search: { enabled: false, maxResults: 3, cacheTtlMinutes: 0 } } },
          plugins: { allow: ["deepseek"] },
          cron: { enabled: false },
        },
      });
      try {
        const install = await owner.cli([
          "plugins",
          "install",
          `npm-pack:${path.resolve(candidate)}`,
          "--force",
          "--accept-capabilities",
        ]);
        expect(install.code, install.stderr).toBe(0);
        await owner.startGateway();
        return { baseUrl: `http://127.0.0.1:${owner.port}/`, close: () => owner.cleanup() };
      } catch (error) {
        return runQaGatewayFixture(
          async (): Promise<never> => {
            throw error;
          },
          () => owner.cleanup(),
        );
      }
    },
  });
  suite.define(() => {
    it("saves DeepSeek search settings, performs a real search, and survives reload", async () => {
      await suite.withPage(
        { viewport: { width: 1440, height: 1200 }, locale: "en-US", serviceWorkers: "block" },
        async ({ page }) => {
          const handoff = await owner.cli(["dashboard", "--json"]);
          expect(handoff.code, handoff.stderr).toBe(0);
          const { browserUrl } = JSON.parse(handoff.stdout) as { browserUrl: string };
          const url = new URL(pathForRoute("search", ""), browserUrl);
          url.hash = new URL(browserUrl).hash;
          expect((await page.goto(url.toString()))?.status()).toBe(200);
          await waitForControlUiGatewayReady(page);
          const surface = page.locator("aurotrone-search-page");
          await surface.getByText("Search provider", { exact: true }).waitFor();
          const picker = surface.getByRole("combobox", { name: "Search provider", exact: true });
          await picker.selectOption("deepseek");
          await surface.getByText("Off", { exact: true }).waitFor();
          await surface.getByRole("switch", { name: "Web search", exact: true }).check();
          await expect.poll(() => picker.inputValue()).toBe("deepseek");
          const readback = async () => {
            const result = await owner.cli(["config", "get", "tools.web.search", "--json"]);
            expect(result.code, result.stderr).toBe(0);
            return JSON.parse(result.stdout);
          };
          await expect.poll(readback).toMatchObject({ provider: "deepseek", enabled: true });
          await surface
            .getByRole("textbox", { name: "Search query", exact: true })
            .fill("Aurotrone configuration site:docs.aurotrone.ai");
          const test = surface.getByRole("button", { name: /^Test (search|DeepSeek)$/ });
          await expect.poll(() => test.isEnabled()).toBe(true);
          await test.click();
          await surface.getByText("Search succeeded", { exact: true }).waitFor({ timeout: 40_000 });
          await surface.locator('a[href^="https://docs.aurotrone.ai/"]').first().waitFor();
          await page.reload();
          await waitForControlUiGatewayReady(page);
          await expect.poll(() => picker.inputValue()).toBe("deepseek");
          expect(await readback()).toMatchObject({ provider: "deepseek", enabled: true });
        },
      );
    }, 120_000);
  });
}
