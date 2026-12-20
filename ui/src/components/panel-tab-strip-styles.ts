import rules from "./panel-tab-strip.css?inline";

const animation = `@keyframes tabstrip-pulse {
  50% {
    opacity: 0.35;
  }
}`;

export const nativePanelTabStripCss = `:is(aurotrone-terminal-panel, aurotrone-browser-panel, aurotrone-desktop-panel, aurotrone-link-reader-panel) {
${rules}
}\n${animation}`;
