import { expect, it } from "vitest";
import { installMockGateway, waitForControlUiRoute } from "../test-helpers/control-ui-e2e.ts";
import {
  captureSidebarUiProof,
  createSidebarCustomizationSuite,
} from "./sidebar-customization.test-support.ts";
import {
  chooseSidebarMenuOption,
  closeSidebarMenu,
  openSidebarMenu,
} from "./sidebar-session-menu.test-support.ts";

const suite = createSidebarCustomizationSuite("Project custom groups");

suite.define(() => {
  it("optionally splits each project by existing custom group and remembers the choice", async () => {
    await suite.withPage(
      { locale: "en-US", viewport: { width: 1280, height: 820 } },
      async ({ page }) => {
        const group = "Review queue";
        await installMockGateway(page, {
          sessionGroups: [group],
          sessions: [
            { key: "agent:main:main", label: "Home" },
            {
              key: "agent:main:release-checks",
              label: "Release checks",
              category: group,
              spawnedWorkspaceDir: "/workspace/Aurotrone",
            },
            {
              key: "agent:main:sidebar-polish",
              label: "Sidebar polish",
              category: group,
              spawnedWorkspaceDir: "/workspace/Aurotrone",
            },
            {
              key: "agent:main:triage-notes",
              label: "Triage notes",
              spawnedWorkspaceDir: "/workspace/Aurotrone",
            },
            {
              key: "agent:main:box-proof",
              label: "Verify screenshot capture",
              category: group,
              spawnedWorkspaceDir: "/workspace/Crabbox",
            },
          ],
        });
        await page.goto(new URL("chat", suite.server.baseUrl).href);
        await waitForControlUiRoute(page, { routeId: "chat" });
        const sidebar = page.locator("aurotrone-app-sidebar:visible");
        const aurotrone = sidebar.locator('[data-session-section="project:/workspace/Aurotrone"]');
        const crabbox = sidebar.locator('[data-session-section="project:/workspace/Crabbox"]');
        const aurotroneGroup = aurotrone.getByRole("button", { name: group, exact: true });
        const crabboxGroup = crabbox.getByRole("button", { name: group, exact: true });
        const aurotroneChat = aurotrone.getByRole("link", { name: "Release checks" });
        const crabboxChat = crabbox.getByRole("link", { name: "Verify screenshot capture" });
        const toggle = page.getByRole("switch", { name: "Nest custom groups" });
        await chooseSidebarMenuOption(page, "Group by", "Project");
        await closeSidebarMenu(page);
        await aurotroneChat.waitFor();
        await crabboxChat.waitFor();
        expect(await aurotroneGroup.count()).toBe(0);
        await captureSidebarUiProof(suite, page, "project-flat.png");

        await openSidebarMenu(page);
        await toggle.click({ timeout: 5000 });
        await closeSidebarMenu(page);
        await aurotroneGroup.waitFor();
        await crabboxGroup.waitFor();
        await aurotrone.getByRole("link", { name: "Triage notes" }).waitFor();
        await captureSidebarUiProof(suite, page, "project-nested.png");
        await openSidebarMenu(page);
        await captureSidebarUiProof(suite, page, "project-toggle.png");
        await closeSidebarMenu(page);

        await aurotroneGroup.click();
        await aurotroneChat.waitFor({ state: "hidden" });
        expect(await crabboxChat.isVisible()).toBe(true);
        await aurotroneGroup.click();
        await aurotroneChat.waitFor();
        await page.reload();
        await aurotroneGroup.waitFor();
        await crabboxGroup.waitFor();
        await openSidebarMenu(page);
        expect(await toggle.getAttribute("aria-checked")).toBe("true");
        await toggle.click();
        await closeSidebarMenu(page);
        await aurotroneGroup.waitFor({ state: "detached" });
        await aurotroneChat.waitFor();
      },
    );
  });
});
