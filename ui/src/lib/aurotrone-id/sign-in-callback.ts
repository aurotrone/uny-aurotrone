import "./sign-in-callback.css";
import { loadUiPreferences } from "../../app/settings.ts";
import {
  applyTypefaceOverrides,
  loadTypefaceStylesheet,
  resolveTypefaces,
} from "../../app/typography.ts";
import { getSafeLocalStorage } from "../../local-storage.ts";
import {
  AUROTRONE_ID_CALLBACK_KEY_PREFIX,
  type AurotroneIdCallbackMessage,
} from "./callback-contract.ts";

export function finishAurotroneIdCallback(): void {
  const params = new URLSearchParams(window.location.search);
  const message: AurotroneIdCallbackMessage = {
    state: params.get("state"),
    code: params.get("code"),
    error: params.get("error"),
  };
  if (message.state) {
    getSafeLocalStorage()?.setItem(
      `${AUROTRONE_ID_CALLBACK_KEY_PREFIX}${message.state}`,
      JSON.stringify(message),
    );
  }
  window.history.replaceState(null, "", window.location.pathname);
  const { theme, fontUi, fontChat } = loadUiPreferences();
  loadTypefaceStylesheet(resolveTypefaces(theme, fontUi, fontChat).ui);
  applyTypefaceOverrides(fontUi, fontChat);
  const status = document.createElement("main");
  status.setAttribute("role", "status");
  status.textContent = message.error
    ? "Sign-in was not completed. You can close this window."
    : "Signed in. You can close this window.";
  document.body.classList.add("aurotrone-id-callback");
  document.body.replaceChildren(status);
  window.close();
}
