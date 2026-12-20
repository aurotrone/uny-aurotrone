import { openAuroIdDocumentConfig } from "./aurotrone-id-document.ts";

export function hasEmbedderTransport(): boolean {
  return (
    typeof window !== "undefined" &&
    window["__aurotroneTransport"] !== undefined &&
    openAuroIdDocumentConfig() !== null
  );
}

export function isRemoteControlUiIngress(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-aurotrone-remote-ingress") === "true"
  );
}
