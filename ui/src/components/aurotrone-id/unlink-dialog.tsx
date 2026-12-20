import "../../styles/exec-approval-card.css";
import { createSignal, onSettled, Show } from "solid-js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { registerAurotroneIdDialogsEnglish } from "../../i18n/locales/en-aurotrone-id-dialogs.ts";
import { registerAurotroneIdEnglish } from "../../i18n/locales/en-aurotrone-id.ts";
import { openAuroIdFeatureSignal } from "../../lib/aurotrone-id/feature-lifetime.ts";
import { openAuroIdUiError, type AurotroneIdUiError } from "../../lib/aurotrone-id/ui-error.ts";
import { registerEnglishCatalog, t } from "../../lib/reactive/i18n.ts";
import { listen } from "../../lib/reactive/listener.ts";
import { showToast } from "../../lib/toast.ts";
import { withPromiseModalHost } from "../promise-modal-host.ts";
import { auroNameFromHostname } from "./auro-name.ts";
import { AurotroneIdErrorMessage } from "./error-message.tsx";

registerEnglishCatalog(registerAurotroneIdDialogsEnglish);
registerEnglishCatalog(registerAurotroneIdEnglish);

export type UnlinkPreview = {
  auro_id: string;
  hostname: string;
  people: number;
  devices: number;
  ownerDevices: number;
  memberDevices: number;
  nodes: number;
};

type UnlinkResult = {
  hostname: string;
  discovery: "confirmed" | "local_only" | "pending" | "refused" | "unconfigured";
  discoveryCode?: string;
  followUpError?: string;
};

export function unlinkLosesAccess(preview: Pick<UnlinkPreview, "people" | "devices">): string {
  return t("aurotroneId.unlinkLosesAccess", {
    people:
      preview.people === 1
        ? t("aurotroneId.unlinkPeopleOne")
        : t("aurotroneId.unlinkPeopleMany", { count: String(preview.people) }),
    devices:
      preview.devices === 1
        ? t("aurotroneId.unlinkDevicesOne")
        : t("aurotroneId.unlinkDevicesMany", { count: String(preview.devices) }),
  });
}

export function showUnlinkDialog(params: {
  client: GatewayBrowserClient;
  hostname: string;
}): Promise<boolean> {
  const feature = openAuroIdFeatureSignal();
  if (feature.aborted) {
    return Promise.resolve(false);
  }
  return withPromiseModalHost<boolean>(undefined, (modal) => {
    modal.render(() => {
      const [preview, setPreview] = createSignal<UnlinkPreview | null>(null);
      const [busy, setBusy] = createSignal(true);
      const [error, setError] = createSignal<AurotroneIdUiError | null>(null);
      let unlinking = false;
      onSettled(() => {
        const stopFeature = listen(
          feature,
          "abort",
          () => {
            if (!unlinking) {
              modal.finish(false);
            }
          },
          { once: true },
        );
        params.client
          .request<UnlinkPreview>("aurotroneId.authority", { action: "unlink_preview" })
          .then(
            (result) => {
              if (!modal.settled) {
                setPreview(result);
              }
            },
            (cause: unknown) => {
              if (!modal.settled) {
                setError(openAuroIdUiError(cause, "setup"));
              }
            },
          )
          .finally(() => setBusy(false));
        return stopFeature;
      });

      const unlink = async (auroId: string) => {
        unlinking = true;
        setBusy(true);
        setError(null);
        let result: UnlinkResult;
        try {
          result = await params.client.request<UnlinkResult>("aurotroneId.authority", {
            action: "unlink",
            auroId,
          });
        } catch (cause) {
          setError(openAuroIdUiError(cause, "unlink"));
          return;
        } finally {
          unlinking = false;
          setBusy(false);
        }
        const done = t("aurotroneId.unlinkDone", { host: result.hostname });
        const description =
          result.followUpError !== undefined
            ? t("aurotroneId.unlinkFollowUpFailed")
            : result.discovery === "pending"
              ? t("aurotroneId.unlinkPending")
              : result.discovery === "refused"
                ? t("aurotroneId.unlinkRefused")
                : undefined;
        showToast(
          description === undefined
            ? {
                severity: "success",
                message: done,
                ...(result.discovery === "local_only"
                  ? { description: t("aurotroneId.unlinkLocalOnly") }
                  : {}),
              }
            : {
                severity: "warning",
                message: done,
                description,
                ...(result.followUpError === undefined ? {} : { detail: result.followUpError }),
              },
        );
        modal.finish(true);
      };

      const close = (event?: Event) => {
        if (unlinking) {
          event?.preventDefault();
          return;
        }
        modal.finish(false);
      };

      const host = () => preview()?.hostname ?? params.hostname;
      return (
        <aurotrone-modal-dialog label={t("aurotroneId.unlinkFromAurotroneId")} onModal-cancel={close}>
          <div class="exec-approval-card aurotrone-id-unlink">
            <h2>{t("aurotroneId.unlinkTitle", { host: host() })}</h2>
            <Show
              when={preview()}
              fallback={
                <Show when={!error()}>
                  <p class="muted" role="status">
                    {t("aurotroneId.unlinkLoading")}
                  </p>
                </Show>
              }
            >
              {(current) => (
                <ul class="aurotrone-id-unlink__warning" data-testid="aurotrone-id-unlink-warning">
                  <li>{unlinkLosesAccess(current())}</li>
                  <li>{t("aurotroneId.unlinkAddressStops", { host: current().hostname })}</li>
                  <li>
                    {t("aurotroneId.unlinkNameRetired", {
                      name: auroNameFromHostname(current().hostname),
                    })}
                  </li>
                  <li>{t("aurotroneId.unlinkLocalStays")}</li>
                </ul>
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
              <button type="button" class="btn" disabled={busy() && unlinking} onClick={close}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                class="btn danger"
                disabled={busy() || !preview()}
                onClick={() => {
                  const current = preview();
                  if (current) {
                    void unlink(current.auro_id);
                  }
                }}
              >
                {t("aurotroneId.unlinkConfirm")}
              </button>
            </aurotrone-modal-actions>
          </div>
        </aurotrone-modal-dialog>
      );
    });
  });
}
