import { buildControlUiSessionPath } from "@aurotrone/session-url-contract";
import type { Page } from "playwright";
import type { ControlUiReadiness } from "../app/control-ui-readiness.ts";

export function controlUiSessionPath(
  sessionKey: string,
  basePath = "",
  namespace: "chat" | "dashboard" = "chat",
): string {
  const pathname = buildControlUiSessionPath({
    namespace,
    sessionKey,
    fallbackAgentId: sessionKey.split(":")[1] || "main",
    basePath,
    shortIdLength: 32,
  });
  return pathname ?? `${basePath}/chat`;
}

export function controlUiSessionUrl(
  baseUrl: string,
  sessionKey: string,
  namespace: "chat" | "dashboard" = "chat",
): string {
  const url = new URL(baseUrl);
  url.pathname =
    buildControlUiSessionPath({
      namespace,
      sessionKey,
      basePath: url.pathname,
      fallbackAgentId: sessionKey.split(":")[1] || "main",
      exactKey: true,
    }) ?? controlUiSessionPath(sessionKey, url.pathname, namespace);
  url.search = "";
  url.hash = "";
  return url.toString();
}

export async function navigateToControlUiSession(page: Page, sessionKey: string): Promise<void> {
  await page.waitForFunction(() => window.aurotroneControlUi !== undefined);
  const expectedPathname = await page.evaluate((sessionPath) => {
    const app: ControlUiReadiness["hook"] | undefined = window.aurotroneControlUi;
    if (!app) {
      throw new Error("Control UI readiness hook is unavailable");
    }
    const pathname = `${app.snapshot().basePath}${sessionPath}`;
    const url = new URL(window.location.href);
    url.pathname = pathname;
    app.navigate("chat", { pathname });
    return url.pathname;
  }, controlUiSessionPath(sessionKey));
  await page.waitForURL((url) => url.pathname === expectedPathname);
  await page.waitForFunction(
    (targetSessionKey) =>
      window.aurotroneControlUi?.snapshot().routeReady === true &&
      window.aurotroneControlUi.snapshot().sessionKey === targetSessionKey,
    sessionKey,
  );
}

export function controlUiBundledGatewayUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.origin;
}

export function controlUiBundledSettingsStorageKey(baseUrl: string): string {
  return `aurotrone.control.settings.v1:${controlUiBundledGatewayUrl(baseUrl)}`;
}
