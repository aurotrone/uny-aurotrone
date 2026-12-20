import type { Locator, Page } from "playwright";

export function navigationDrawerToggle(page: Page): Locator {
  return page
    .locator("aurotrone-app-topbar, aurotrone-chat-page, aurotrone-new-session-page")
    .getByRole("button", { name: /^(Expand|Collapse) sidebar$/, includeHidden: true })
    .filter({ visible: true })
    .first();
}
