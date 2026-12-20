import { createSignal } from "solid-js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { webKitHostWindow } from "../../app/native-webkit-bridge.ts";
import { getSafeLocalStorage } from "../../local-storage.ts";
import {
  openExternalUrlSafe,
  reserveExternalWindowForDeferredNavigation,
} from "../open-external-url.ts";
import { listen } from "../reactive/listener.ts";
import { showToast } from "../toast.ts";
import { browserSignOutUrl, signedInIssuer } from "./browser-sign-out.ts";
import {
  AUROTRONE_ID_CALLBACK_KEY_PREFIX,
  AUROTRONE_ID_CALLBACK_PATH,
  type AurotroneIdCallbackMessage,
} from "./callback-contract.ts";
import type { AurotroneIdSignedIn } from "./types.ts";

const STORAGE_KEY = "aurotrone.aurotroneId.account";
const SIGN_OUT_KEY = "aurotrone.aurotroneId.signedOut";
const RETURN_KEY = "aurotrone.aurotroneId.returnBase";
const ISSUER_KEY = "aurotrone.aurotroneId.issuer";
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

const nextSignOutEpoch = () => `${Date.now()}:${Math.random()}`;

function readStored(): AurotroneIdSignedIn | null {
  try {
    const raw = getSafeLocalStorage()?.getItem(STORAGE_KEY);
    // SAFETY: idToken and exp are checked below before the value is used.
    const value = raw ? (JSON.parse(raw) as AurotroneIdSignedIn) : null;
    return value && typeof value.idToken === "string" && value.exp * 1000 > Date.now() + 60_000
      ? value
      : null;
  } catch {
    return null;
  }
}

let currentAccount = readStored();
let accountEpoch = getSafeLocalStorage()?.getItem(SIGN_OUT_KEY);
const [account, setAccount] = createSignal<AurotroneIdSignedIn | null>(currentAccount);
const accountListeners = new Set<(value: AurotroneIdSignedIn | null) => void>();

function publishAccount(value: AurotroneIdSignedIn | null): void {
  currentAccount = value;
  accountEpoch = getSafeLocalStorage()?.getItem(SIGN_OUT_KEY);
  setAccount(value);
  accountListeners.forEach((listener) => listener(value));
}
listen(window, "storage", (event) => {
  if (event.key === SIGN_OUT_KEY || event.key === null) {
    publishAccount(null);
  } else if (event.key === STORAGE_KEY) {
    publishAccount(readStored());
  }
});

if (new URL(window.location.href).searchParams.get("aurotrone_id_signed_out") === "1") {
  getSafeLocalStorage()?.removeItem(STORAGE_KEY);
  getSafeLocalStorage()?.setItem(SIGN_OUT_KEY, nextSignOutEpoch());
  publishAccount(null);
  const clean = new URL(window.location.href);
  clean.searchParams.delete("aurotrone_id_signed_out");
  window.history.replaceState(null, "", clean.href);
}

export function subscribeAurotroneIdAccount(listener: (value: AurotroneIdSignedIn | null) => void) {
  accountListeners.add(listener);
  return () => {
    accountListeners.delete(listener);
  };
}

export function openAuroIdAccount(): AurotroneIdSignedIn | null {
  account();
  const current = currentAccount;
  if (getSafeLocalStorage()?.getItem(SIGN_OUT_KEY) !== accountEpoch) {
    return null;
  }
  if (current && current.exp * 1000 <= Date.now() + 60_000) {
    return null;
  }
  return current;
}

export function signOutOfAurotroneId(): void {
  const signedIn = currentAccount;
  const returnTo = getSafeLocalStorage()?.getItem(RETURN_KEY) ?? `${window.location.origin}/`;
  const issuer = getSafeLocalStorage()?.getItem(ISSUER_KEY);
  try {
    getSafeLocalStorage()?.removeItem(STORAGE_KEY);
    getSafeLocalStorage()?.setItem(SIGN_OUT_KEY, nextSignOutEpoch());
  } finally {
    publishAccount(null);
  }
  if (signedIn) {
    try {
      window.location.assign(
        browserSignOutUrl(issuer ?? signedInIssuer(signedIn.idToken), returnTo),
      );
    } catch {
      showToast({
        severity: "warning",
        message:
          "You are signed out here, but Aurotrone ID sign-out could not finish. Open Aurotrone ID to sign out there.",
      });
    }
  }
}

function keep(signedIn: AurotroneIdSignedIn): void {
  getSafeLocalStorage()?.setItem(STORAGE_KEY, JSON.stringify(signedIn));
  publishAccount(signedIn);
}

function openAuroIdRedirectUri(basePath: string): string {
  return `${window.location.origin}${basePath.replace(/\/+$/, "")}${AUROTRONE_ID_CALLBACK_PATH}`;
}

function awaitCallback(state: string): Promise<AurotroneIdCallbackMessage> {
  const key = `${AUROTRONE_ID_CALLBACK_KEY_PREFIX}${state}`;
  return new Promise<AurotroneIdCallbackMessage>((resolve, reject) => {
    let stopListening = () => {};
    const stop = () => {
      window.clearTimeout(timer);
      stopListening();
      getSafeLocalStorage()?.removeItem(key);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key || !event.newValue) {
        return;
      }
      stop();
      try {
        // SAFETY: this key is written only by the sign-in callback page with this message shape.
        resolve(JSON.parse(event.newValue) as AurotroneIdCallbackMessage);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    };
    const timer = window.setTimeout(() => {
      stop();
      reject(new Error("Sign-in timed out. Try again."));
    }, SIGN_IN_TIMEOUT_MS);
    stopListening = listen(window, "storage", onStorage);
  });
}

function centeredPopupFeatures(size: { width: number; height: number }): string {
  const width = Math.min(size.width, window.screen.availWidth);
  const height = Math.min(size.height, window.screen.availHeight);
  const left = Math.round(window.screenX + (window.outerWidth - width) / 2);
  const top = Math.round(window.screenY + (window.outerHeight - height) / 2);
  return `popup,width=${width},height=${height},left=${left},top=${top}`;
}

export async function signInWithAurotroneId(params: {
  client: GatewayBrowserClient;
  basePath: string;
}): Promise<AurotroneIdSignedIn> {
  const signOutGeneration = getSafeLocalStorage()?.getItem(SIGN_OUT_KEY);
  const assertCurrent = () => {
    if (getSafeLocalStorage()?.getItem(SIGN_OUT_KEY) !== signOutGeneration) {
      throw new Error("You signed out while sign-in was in progress. Start again.");
    }
  };
  const nativeHandler = webKitHostWindow()?.webkit?.messageHandlers?.aurotroneIdSignIn;
  const nativeSignIn = nativeHandler?.postMessage.bind(nativeHandler);
  const popup = nativeSignIn
    ? null
    : reserveExternalWindowForDeferredNavigation({
        popup: centeredPopupFeatures({ width: 520, height: 720 }),
      });
  try {
    const started = await params.client.request<{ authorizationUrl: string; state: string }>(
      "aurotroneId.authority",
      { action: "account_begin", redirectUri: openAuroIdRedirectUri(params.basePath) },
    );
    assertCurrent();
    getSafeLocalStorage()?.setItem(ISSUER_KEY, new URL(started.authorizationUrl).origin);
    let returned: AurotroneIdCallbackMessage;
    if (nativeSignIn) {
      returned = await nativeSignIn({ authorizationUrl: started.authorizationUrl });
    } else {
      if (popup) {
        popup.location.href = started.authorizationUrl;
      } else {
        openExternalUrlSafe(started.authorizationUrl);
      }
      returned = await awaitCallback(started.state);
    }
    assertCurrent();
    if (returned.error || !returned.code) {
      throw new Error("Sign-in did not finish. Try again.");
    }
    const done = await params.client.request<{
      account: Omit<AurotroneIdSignedIn, "idToken">;
      idToken: string;
    }>("aurotroneId.authority", {
      action: "account_complete",
      state: started.state,
      code: returned.code,
    });
    const signedIn = { ...done.account, idToken: done.idToken };
    assertCurrent();
    getSafeLocalStorage()?.setItem(
      RETURN_KEY,
      `${window.location.origin}${params.basePath.replace(/\/+$/, "")}/`,
    );
    keep(signedIn);
    return signedIn;
  } catch (error) {
    popup?.close();
    throw error;
  }
}

export function readAurotroneIdSignOutGeneration(): string | null | undefined {
  return getSafeLocalStorage()?.getItem(SIGN_OUT_KEY);
}

export function keepAurotroneIdDeviceSignIn(
  signedIn: AurotroneIdSignedIn,
  issuerOrigin: string,
  basePath: string,
): void {
  getSafeLocalStorage()?.setItem(ISSUER_KEY, issuerOrigin);
  getSafeLocalStorage()?.setItem(
    RETURN_KEY,
    `${window.location.origin}${basePath.replace(/\/+$/, "")}/`,
  );
  keep(signedIn);
}

export function guardAurotroneIdAccount(signedIn: AurotroneIdSignedIn): () => void {
  const epoch = getSafeLocalStorage()?.getItem(SIGN_OUT_KEY);
  return () => {
    if (
      openAuroIdAccount()?.idToken !== signedIn.idToken ||
      readStored()?.idToken !== signedIn.idToken ||
      getSafeLocalStorage()?.getItem(SIGN_OUT_KEY) !== epoch
    ) {
      throw new Error("You signed out while linking was in progress. Sign in again.");
    }
  };
}

export async function requestAurotroneIdLinkCode(
  client: GatewayBrowserClient,
  signedIn: AurotroneIdSignedIn,
): Promise<string> {
  const assertCurrent = guardAurotroneIdAccount(signedIn);
  assertCurrent();
  const result = await client.request<{ code: string }>("aurotroneId.authority", {
    action: "account_link_code",
    idToken: signedIn.idToken,
  });
  assertCurrent();
  return result.code;
}
