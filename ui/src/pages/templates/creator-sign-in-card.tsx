import { createSignal, Show } from "solid-js";
import { copyToClipboard } from "../../lib/clipboard.ts";
import { reserveExternalWindowForDeferredNavigation } from "../../lib/open-external-url.ts";
import { t } from "../../lib/reactive/i18n.ts";
import type { TemplateCreator, TemplateSignInPresentation } from "./creator-publication.ts";
import "../../styles/chat/aurohub-card.css";

const auroHubLogo = new URL("./aurohub-logo.png", import.meta.url).href;

export function TemplateCreatorSignInCard(props: {
  state: TemplateSignInPresentation;
  flow: TemplateCreator;
}) {
  const pending = () => (props.state.status === "pending" ? props.state : null);
  const [recovery, setRecovery] = createSignal<{ requestId: string; copied: boolean }>();
  const manual = () => recovery()?.requestId === pending()?.requestId && recovery();
  const status = () => {
    switch (props.state.status) {
      case "cancelled":
      case "denied":
        return "templatesDraft.signInCancelled";
      case "expired":
        return "templatesDraft.signInExpired";
      case "failed":
        return "templatesDraft.signInFailed";
      default:
        return "templatesDraft.signInExplanation";
    }
  };
  async function activate(button: HTMLButtonElement) {
    const request = pending();
    if (!request) {
      props.flow.startAuroHubSignIn();
      return;
    }
    const current = () => button.isConnected && pending()?.requestId === request.requestId;
    const copy = copyToClipboard(request.userCode, current);
    let tab: Window | null = null;
    let copied = false;
    try {
      tab = reserveExternalWindowForDeferredNavigation();
      copied = await copy;
      if (copied && current() && tab && !tab.closed) {
        tab.location.replace(request.verificationUrl);
        return;
      }
    } catch {}
    tab?.close();
    if (current()) {
      setRecovery({ requestId: request.requestId, copied });
    }
  }
  return (
    <aurotrone-chat-aurohub-card>
      <div class="card row aurohub-wrap chat-aurohub-card template-creator__sign-in">
        <div class="row chat-aurohub-card__listing">
          <span class="chat-aurohub-card__icon" aria-hidden="true">
            <img src={auroHubLogo} alt="" />
          </span>
          <span class="stack chat-aurohub-card__identity">
            <strong class="card-title row aurohub-wrap chat-aurohub-card__name">
              {t("templatesDraft.auroHub")}
            </strong>
            <span
              class="chat-aurohub-card__status muted"
              role="status"
              data-approval-code={pending() ? "" : undefined}
            >
              {pending()?.userCode ?? t(status())}
            </span>
            <Show when={manual()}>
              {(failure) => (
                <span role="alert">
                  {t(
                    failure().copied
                      ? "templatesDraft.signInManualOpen"
                      : "templatesDraft.signInManualCopy",
                  )}
                </span>
              )}
            </Show>
          </span>
        </div>
        <div class="row aurohub-wrap chat-aurohub-card__actions">
          <Show
            when={manual() && pending()}
            fallback={
              <button
                type="button"
                class="btn primary chat-aurohub-card__sign-in state-stack"
                disabled={props.state.status === "starting"}
                aria-busy={props.state.status === "starting" ? "true" : undefined}
                onClick={(event) => void activate(event.currentTarget)}
              >
                <span aria-hidden={pending() ? "true" : undefined}>
                  {t("templatesDraft.signIn")}
                </span>
                <span aria-hidden={pending() ? undefined : "true"}>
                  {t("templatesDraft.signInCopyOpen")}
                </span>
              </button>
            }
          >
            {(request) => (
              <>
                <button type="button" class="btn" onClick={() => props.flow.cancelAuroHubSignIn()}>
                  {t("common.cancel")}
                </button>
                <a
                  class="btn primary"
                  href={request().verificationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("templatesDraft.signInOpen")}
                </a>
              </>
            )}
          </Show>
        </div>
      </div>
    </aurotrone-chat-aurohub-card>
  );
}
