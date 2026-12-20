import "../../styles/exec-approval-card.css";
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { registerAurotroneIdDialogsEnglish } from "../../i18n/locales/en-aurotrone-id-dialogs.ts";
import { registerAurotroneIdEnglish } from "../../i18n/locales/en-aurotrone-id.ts";
import {
  guardAurotroneIdAccount,
  subscribeAurotroneIdAccount,
} from "../../lib/aurotrone-id/account.ts";
import { openAuroIdFeatureSignal } from "../../lib/aurotrone-id/feature-lifetime.ts";
import {
  cancelRebind,
  commitRebind,
  prepareRebind,
  type RebindCommitResult,
  type RebindPlan,
  type RebindRefusal,
} from "../../lib/aurotrone-id/rebind.ts";
import type { AurotroneIdSignedIn } from "../../lib/aurotrone-id/types.ts";
import { openAuroIdUiError, type AurotroneIdUiError } from "../../lib/aurotrone-id/ui-error.ts";
import { registerEnglishCatalog, t } from "../../lib/reactive/i18n.ts";
import { listen } from "../../lib/reactive/listener.ts";
import { showToast } from "../../lib/toast.ts";
import { withPromiseModalHost } from "../promise-modal-host.ts";
import { AurotroneIdErrorMessage } from "./error-message.tsx";

registerEnglishCatalog(registerAurotroneIdDialogsEnglish);
registerEnglishCatalog(registerAurotroneIdEnglish);

function rebindRefusalMessage(refusal: RebindRefusal, hostname: string): string {
  switch (refusal.code) {
    case "bad_kit":
      return t("aurotroneId.moveKeysBadKit");
    case "wrong_kit":
      return t("aurotroneId.moveKeysWrongKit", { fp: refusal.kitRoot, host: hostname });
    case "published_unverifiable":
      return t("aurotroneId.moveKeysUnverifiable");
    case "published_unavailable":
    case "binding_seq_too_low":
      return t("aurotroneId.moveKeysUnavailable");
    default:
      return refusal satisfies never;
  }
}

function KeyRow(props: { label: string; from: string; to: string }) {
  return (
    <div class="aurotrone-id-move-keys__row exec-approval-meta-row">
      <span>{props.label}</span>
      <span>
        <span class="aurotrone-id-move-keys__fp mono">{props.from}</span> →{" "}
        <span class="aurotrone-id-move-keys__fp mono">{props.to}</span>
      </span>
    </div>
  );
}

export function showMoveKeysDialog(params: {
  client: GatewayBrowserClient;
  signedIn: AurotroneIdSignedIn;
  hostname: string;
}): Promise<boolean> {
  const assertAccount = guardAurotroneIdAccount(params.signedIn);
  const feature = openAuroIdFeatureSignal();
  if (feature.aborted) {
    return Promise.resolve(false);
  }
  return withPromiseModalHost<boolean>(undefined, (modal) => {
    modal.render(() => {
      const [kit, setKit] = createSignal("");
      const [plan, setPlan] = createSignal<RebindPlan | null>(null);
      const [busy, setBusy] = createSignal(false);
      const [refused, setRefused] = createSignal<string | null>(null);
      const [error, setError] = createSignal<AurotroneIdUiError | null>(null);
      const fail = (cause: unknown) => setError(openAuroIdUiError(cause, "setup"));
      let inFlight = false;
      let committing = false;
      let retired = false;
      let input: HTMLInputElement | undefined;
      const retire = () => {
        retired = true;
        setPlan(null);
        setKit("");
        if (input) {
          input.value = "";
          input.defaultValue = "";
        }
        if (!committing) {
          modal.finish(false);
        }
      };
      onSettled(() => {
        const unsubscribe = subscribeAurotroneIdAccount(() => {
          try {
            assertAccount();
          } catch {
            retire();
          }
        });
        const stopFeature = listen(feature, "abort", retire, { once: true });
        if (feature.aborted) {
          retire();
        }
        return () => {
          unsubscribe();
          stopFeature();
          if (input) {
            input.value = "";
            input.defaultValue = "";
          }
          setKit("");
          setPlan(null);
        };
      });
      const run = async (operation: () => Promise<void>) => {
        inFlight = true;
        setBusy(true);
        try {
          await operation();
        } finally {
          inFlight = false;
          setBusy(false);
        }
      };

      const check = (kitText: string) =>
        run(async () => {
          setRefused(null);
          setError(null);
          try {
            const result = await prepareRebind({
              client: params.client,
              signedIn: params.signedIn,
              kitText,
            });
            if (retired || modal.settled) {
              return;
            }
            if (result.ok) {
              setKit("");
              setPlan(result.plan);
            } else {
              setRefused(rebindRefusalMessage(result, params.hostname));
            }
          } catch (cause) {
            if (retired || modal.settled) {
              return;
            }
            fail(cause);
          }
        });

      const move = (current: RebindPlan) =>
        run(async () => {
          setError(null);
          let result: RebindCommitResult;
          try {
            if (retired || feature.aborted) {
              retire();
              return;
            }
            committing = true;
            result = await commitRebind(params.client, current);
          } catch (cause) {
            if (retired) {
              showToast({ severity: "error", message: openAuroIdUiError(cause, "setup").message });
              modal.finish(false);
            } else {
              fail(cause);
            }
            return;
          } finally {
            committing = false;
          }
          setPlan(null);
          showToast(
            result.followUpError === undefined
              ? { severity: "success", message: t("aurotroneId.moveKeysDone") }
              : {
                  severity: "warning",
                  message: t("aurotroneId.moveKeysDone"),
                  description: t("aurotroneId.moveKeysFollowUpFailed", { command: result.nextStep }),
                },
          );
          modal.finish(true);
        });

      const close = (event?: Event) => {
        if (inFlight) {
          event?.preventDefault();
          return;
        }
        if (plan()) {
          void cancelRebind(params.client).catch(() => undefined);
        }
        setPlan(null);
        setKit("");
        modal.finish(false);
      };

      return (
        <aurotrone-modal-dialog label={t("aurotroneId.moveToNewKeys")} onModal-cancel={close}>
          <div class="exec-approval-card aurotrone-id-move-keys">
            <h2>{t("aurotroneId.moveToNewKeys")}</h2>
            <p>{t("aurotroneId.moveKeysBody", { host: params.hostname })}</p>
            <Switch>
              <Match when={plan()}>
                {(current) => (
                  <>
                    <h3>{t("aurotroneId.moveKeysConfirm")}</h3>
                    <div class="aurotrone-id-move-keys__keys exec-approval-meta">
                      <div class="aurotrone-id-move-keys__row exec-approval-meta-row">
                        <span>{t("aurotroneId.moveKeysRoot")}</span>
                        <span>
                          <span class="aurotrone-id-move-keys__fp mono">{current().root}</span>{" "}
                          <span class="muted">{t("aurotroneId.moveKeysRootMatches")}</span>
                        </span>
                      </div>
                      <KeyRow
                        label={t("aurotroneId.moveKeysBinding")}
                        from={String(current().bindingSeq.from)}
                        to={String(current().bindingSeq.to)}
                      />
                      <KeyRow
                        label={t("aurotroneId.moveKeysEndpoint")}
                        from={current().endpoint.from}
                        to={current().endpoint.to}
                      />
                      <KeyRow
                        label={t("aurotroneId.moveKeysGateway")}
                        from={current().gateway.from}
                        to={current().gateway.to}
                      />
                    </div>
                  </>
                )}
              </Match>
              <Match when={!plan()}>
                <form
                  id="aurotrone-id-move-keys-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void check(kit());
                  }}
                >
                  <label class="field">
                    <span>{t("aurotroneId.moveKeysKit")}</span>
                    <input
                      ref={(element) => (input = element)}
                      type="password"
                      name="recovery-code"
                      autocomplete="off"
                      spellcheck="false"
                      class="mono"
                      value={kit()}
                      disabled={busy()}
                      onInput={(event) => setKit(event.currentTarget.value)}
                    />
                    <small>{t("aurotroneId.moveKeysKitHint")}</small>
                  </label>
                </form>
              </Match>
            </Switch>
            <Show when={refused()}>
              {(message) => (
                <p class="callout danger" role="alert">
                  {message()}
                </p>
              )}
            </Show>
            <Show when={error()}>
              {(current) => (
                <div class="callout danger" role="alert">
                  <AurotroneIdErrorMessage error={current()} />
                </div>
              )}
            </Show>
            <aurotrone-modal-actions class="exec-approval-actions">
              <button type="button" class="btn" disabled={busy()} onClick={close}>
                {t("common.cancel")}
              </button>
              <Show
                when={plan()}
                fallback={
                  <button
                    type="submit"
                    form="aurotrone-id-move-keys-form"
                    class="btn primary"
                    disabled={busy() || !kit().trim()}
                  >
                    {t("aurotroneId.moveKeysCheck")}
                  </button>
                }
              >
                {(current) => (
                  <button
                    type="button"
                    class="btn primary"
                    disabled={busy()}
                    onClick={() => void move(current())}
                  >
                    {t("aurotroneId.moveKeysMove")}
                  </button>
                )}
              </Show>
            </aurotrone-modal-actions>
          </div>
        </aurotrone-modal-dialog>
      );
    });
  });
}
