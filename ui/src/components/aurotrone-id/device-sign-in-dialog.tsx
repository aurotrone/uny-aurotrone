import "./owner-devices-dialog.css";
import { createSignal, onSettled, Show } from "solid-js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { registerAurotroneIdDialogsEnglish } from "../../i18n/locales/en-aurotrone-id-dialogs.ts";
import { registerAurotroneIdEnglish } from "../../i18n/locales/en-aurotrone-id.ts";
import {
  beginAurotroneIdDeviceSignIn,
  finishAurotroneIdDeviceSignIn,
  type AurotroneIdDeviceSignIn,
  type AurotroneIdLinkOutcome,
} from "../../lib/aurotrone-id/device-sign-in.ts";
import { openAuroIdFeatureSignal } from "../../lib/aurotrone-id/feature-lifetime.ts";
import type { AurotroneIdSignedIn } from "../../lib/aurotrone-id/types.ts";
import { openAuroIdUiError, type AurotroneIdUiError } from "../../lib/aurotrone-id/ui-error.ts";
import { registerEnglishCatalog, t } from "../../lib/reactive/i18n.ts";
import { showToast } from "../../lib/toast.ts";
import { withPromiseModalHost } from "../promise-modal-host.ts";
import { IconButton } from "../solid/icon-button.tsx";
import { AurotroneIdErrorMessage } from "./error-message.tsx";

registerEnglishCatalog(registerAurotroneIdDialogsEnglish);
registerEnglishCatalog(registerAurotroneIdEnglish);

export function showDeviceSignInDialog(params: {
  client: GatewayBrowserClient;
  basePath: string;
  link?: boolean;
}): Promise<{ signedIn: AurotroneIdSignedIn; link?: AurotroneIdLinkOutcome } | null> {
  const lifetime = { signal: openAuroIdFeatureSignal(), value: null };
  return withPromiseModalHost<{
    signedIn: AurotroneIdSignedIn;
    link?: AurotroneIdLinkOutcome;
  } | null>(lifetime, (modal) => {
    modal.render(() => {
      const [started, setStarted] = createSignal<AurotroneIdDeviceSignIn | null>(null);
      const [error, setError] = createSignal<AurotroneIdUiError | null>(null);
      onSettled(() => {
        const stop = new AbortController();
        void (async () => {
          try {
            const code = await beginAurotroneIdDeviceSignIn(params.client);
            stop.signal.throwIfAborted();
            setStarted(code);
            const done = await finishAurotroneIdDeviceSignIn({
              client: params.client,
              started: code,
              basePath: params.basePath,
              signal: stop.signal,
              link: params.link,
            });
            if (!params.link) {
              showToast({
                severity: "success",
                message: t("aurotroneId.signedIn", {
                  account: done.signedIn.email ?? t("aurotroneId.accountFallback"),
                }),
              });
            }
            modal.finish(done);
          } catch (cause) {
            if (!stop.signal.aborted && !modal.settled) {
              setError(openAuroIdUiError(cause, "signIn"));
            }
          }
        })();
        return () => stop.abort();
      });
      return (
        <aurotrone-modal-dialog
          class="aurotrone-id-owner-dialog aurotrone-id-owner-dialog--approval"
          label={t("aurotroneId.deviceSignInTitle")}
          onModal-cancel={() => modal.finish(null)}
        >
          <div class="exec-approval-card aurotrone-id-devices">
            <h2 class="aurotrone-id-devices__title">{t("aurotroneId.deviceSignInTitle")}</h2>
            <IconButton
              class="aurotrone-id-devices__close"
              icon="x"
              label={t("common.close")}
              tooltip={false}
              onClick={() => modal.finish(null)}
            />
            <Show
              when={error()}
              fallback={
                <>
                  <p class="aurotrone-id-devices__description">{t("aurotroneId.deviceSignInBody")}</p>
                  <div class="aurotrone-id-approval__number" aria-live="polite">
                    <Show
                      when={started()}
                      fallback={
                        <span class="aurotrone-id-approval__waiting">
                          <span class="btn__spinner" aria-hidden="true" />
                        </span>
                      }
                    >
                      {(code) => <span class="mono">{code().userCode}</span>}
                    </Show>
                  </div>
                  <Show when={started()}>
                    {(code) => (
                      <>
                        <span class="aurotrone-id-approval__waiting">
                          <span class="btn__spinner" aria-hidden="true" />
                          {t("aurotroneId.deviceSignInWaiting")}
                        </span>
                        <aurotrone-modal-actions class="exec-approval-actions">
                          <button type="button" class="btn" onClick={() => modal.finish(null)}>
                            {t("common.cancel")}
                          </button>
                          <a
                            class="btn primary"
                            data-link-reader-external
                            href={code().verificationUriComplete ?? code().verificationUri}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {t("aurotroneId.deviceSignInOpen")}
                          </a>
                        </aurotrone-modal-actions>
                      </>
                    )}
                  </Show>
                </>
              }
            >
              {(message) => (
                <div class="aurotrone-id-devices__error" role="alert">
                  <AurotroneIdErrorMessage error={message()} />
                </div>
              )}
            </Show>
          </div>
        </aurotrone-modal-dialog>
      );
    });
  });
}
