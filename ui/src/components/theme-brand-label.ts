import { currentThemeBranding } from "../app/theme-branding.ts";
import { t } from "../i18n/index.ts";

export function askBrandLabel(translate: typeof t = t): string {
  const brand = currentThemeBranding().brandName;
  return brand === "Aurotrone" ? translate("nav.askAurotrone") : translate("nav.askBrand", { brand });
}
