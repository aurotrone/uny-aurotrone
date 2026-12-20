import rules from "./dock-panel.css?inline";

export const nativeDockPanelCss = `:is(aurotrone-terminal-panel, aurotrone-browser-panel, aurotrone-desktop-panel, aurotrone-link-reader-panel) {
${rules
  .replace(/:host(?:\(([^)]+)\))?/gu, "&$1")
  .replace(/:is\(\.bp,\s*\.tp\)/gu, ":where(.bp, .tp)")}
}`;
