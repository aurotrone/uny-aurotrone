import "./owner-devices-dialog.css";
import { createSignal, For, Show } from "solid-js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { resolveControlUiPaths } from "../../app/browser.ts";
import { registerAurotroneIdDialogsEnglish } from "../../i18n/locales/en-aurotrone-id-dialogs.ts";
import { registerAurotroneIdEnglish } from "../../i18n/locales/en-aurotrone-id.ts";
import { shouldHandleNavigationClick } from "../../lib/navigation-click.ts";
import { openAuroIdFeatureSignal } from "../../lib/aurotrone-id/feature-lifetime.ts";
import { ownerApprovalFor } from "../../lib/aurotrone-id/owner-approval-lifetime.ts";
import type { OwnerApproval, OwnerApprovalRequest } from "../../lib/aurotrone-id/owner-approval.ts";
import { openAuroIdUiError } from "../../lib/aurotrone-id/ui-error.ts";
import { registerEnglishCatalog, t } from "../../lib/reactive/i18n.ts";
import { projectOwner } from "../../lib/reactive/projection.ts";
import { showToast } from "../../lib/toast.ts";
import { accessPageHref } from "../../pages/access/access-location.ts";
import { withPromiseModalHost } from "../promise-modal-host.ts";
import { IconButton } from "../solid/icon-button.tsx";
import { auroNameFromHostname } from "./auro-name.ts";
import { AurotroneIdErrorMessage } from "./error-message.tsx";
import { createOwnerDialogMotion } from "./owner-dialog-motion.ts";

registerEnglishCatalog(registerAurotroneIdDialogsEnglish);
registerEnglishCatalog(registerAurotroneIdEnglish);

function ApprovalRow(props: {
  request: OwnerApprovalRequest;
  auro: string;
  onDecide: (...args: Parameters<OwnerApproval["decide"]>) => void;
  onDevices: () => void;
  onClose: () => void;
}) {
  const [days, setDays] = createSignal("");
  const [comparedCode, setComparedCode] = createSignal("");
  const expiry = () => (days().trim() ? Number(days()) : null);
  const valid = () =>
    expiry() === null || (Number.isSafeInteger(expiry()) && expiry()! > 0 && expiry()! <= 3650);
  const inactive = () => props.request.expired || props.request.uncertain;
  return (
    <section class="aurotrone-id-approval__request">
      <strong class="aurotrone-id-approval__browser aurotrone-id-owner-enter">
        {props.request.label}
      </strong>
      <Show when={props.request.member}>
        {(member) => (
          <p class="aurotrone-id-devices__description">
            {t("aurotroneId.approvalMemberClaim", { member: member().name })}
            <br />
            {t("aurotroneId.approvalMemberRequest")}
            <Show when={member().email && member().email !== member().name}>
              <br />
              {member().email}
            </Show>
            <Show when={member().location}>
              <br />
              {t("aurotroneId.approvalReportedLocation", { location: member().location! })}
            </Show>
          </p>
        )}
      </Show>
      <Show when={!props.request.error && !props.request.expired}>
        <p class="aurotrone-id-devices__description aurotrone-id-owner-enter">
          {props.request.member
            ? t("aurotroneId.approvalMemberCompare", { member: props.request.member.name })
            : t("aurotroneId.approvalCompare")}
        </p>
      </Show>
      <Show when={!props.request.error && !props.request.expired && props.request.tools}>
        {(tools) => (
          <p class="aurotrone-id-devices__description aurotrone-id-owner-enter">
            {t("aurotroneId.approvalRunsTools", {
              device: props.request.label,
              auro: props.auro,
              surface:
                [...new Set([...tools().caps, ...tools().commands])].join(", ") ||
                t("aurotroneId.approvalNoTools"),
            })}
          </p>
        )}
      </Show>
      <Show when={props.request.expired && !props.request.uncertain}>
        <p class="aurotrone-id-devices__description">{t("aurotroneId.errorApprovalExpired")}</p>
      </Show>
      <Show when={!props.request.member && (props.request.code || !inactive())}>
        <div
          class={[
            "aurotrone-id-approval__number",
            { "aurotrone-id-approval__number--inactive": inactive() },
          ]}
          aria-live="polite"
        >
          <Show
            when={props.request.code}
            fallback={
              <span class="aurotrone-id-approval__waiting aurotrone-id-owner-enter">
                <span class="btn__spinner" aria-hidden="true" />
                {t("aurotroneId.approvalWaiting")}
              </span>
            }
          >
            {(code) => (
              <span class="aurotrone-id-owner-enter">
                {code().replace(/^(\d{3})(\d{3})$/, "$1 $2")}
              </span>
            )}
          </Show>
        </div>
      </Show>
      <Show when={!inactive()}>
        <Show when={props.request.member}>
          <label class="field">
            <span>{t("aurotroneId.approvalMemberCode")}</span>
            <input
              type="text"
              inputmode="numeric"
              maxlength="6"
              autocomplete="off"
              value={comparedCode()}
              onInput={(event) => setComparedCode(event.currentTarget.value)}
              disabled={props.request.busy}
            />
          </label>
        </Show>
        <Show when={!props.request.member}>
          <label class="aurotrone-id-approval__expiry aurotrone-id-owner-enter">
            <span>
              {t("aurotroneId.regenExpiry")}
              <small>{t("aurotroneId.regenExpiryHint")}</small>
            </span>
            <input
              type="number"
              min="1"
              max="3650"
              inputmode="numeric"
              value={days()}
              onInput={(event) => setDays(event.currentTarget.value)}
              disabled={props.request.busy}
            />
          </label>
        </Show>
        <aurotrone-modal-actions class="exec-approval-actions aurotrone-id-owner-enter">
          <button
            type="button"
            class="btn"
            disabled={props.request.busy}
            onClick={() => props.onDecide(props.request.id, false)}
          >
            {t(props.request.member ? "aurotroneId.approvalMemberDeny" : "aurotroneId.approvalDeny")}
          </button>
          <button
            type="button"
            class="btn primary"
            disabled={
              props.request.busy ||
              !props.request.code ||
              !valid() ||
              (Boolean(props.request.member) && comparedCode() !== props.request.code)
            }
            onClick={() => {
              const duration = expiry();
              props.onDecide(
                props.request.id,
                true,
                duration === null ? null : Math.floor(Date.now() / 1000) + duration * 86400,
                comparedCode(),
              );
            }}
          >
            {t(
              props.request.member
                ? "aurotroneId.approvalMemberApprove"
                : "aurotroneId.approvalApprove",
            )}
          </button>
        </aurotrone-modal-actions>
      </Show>
      <Show when={props.request.uncertain}>
        <aurotrone-modal-actions class="exec-approval-actions aurotrone-id-owner-enter">
          <Show
            when={props.request.memberDevice}
            fallback={
              <button type="button" class="btn primary" onClick={() => props.onDevices()}>
                {t("aurotroneId.yourDevices")}
              </button>
            }
          >
            {(device) => (
              <a
                class="btn primary"
                href={accessPageHref(resolveControlUiPaths(window.location.pathname)[0], {
                  member: device().accountId,
                  device: device().peerKey,
                })}
                onClick={(event) => {
                  if (shouldHandleNavigationClick(event)) {
                    props.onClose();
                  }
                }}
              >
                {t("aurotroneId.approvalMemberDevices")}
              </a>
            )}
          </Show>
        </aurotrone-modal-actions>
      </Show>
    </section>
  );
}

export function showOwnerApprovalDialog(params: {
  client: GatewayBrowserClient;
  onDevices: () => void;
}): Promise<void> {
  const owner = ownerApprovalFor(params.client);
  const lifetime = { signal: openAuroIdFeatureSignal(), value: undefined };
  return withPromiseModalHost<void>(lifetime, (modal) => {
    modal.render(() => {
      const motion = createOwnerDialogMotion();
      const projection = owner ? projectOwner(owner, (value) => value.read()) : null;
      const decide = async (...args: Parameters<OwnerApproval["decide"]>) => {
        const outcome = await owner?.decide(...args);
        if (!outcome || modal.settled) {
          return;
        }
        const [, approve] = args;
        const message = !approve
          ? t("aurotroneId.approvalDenyUnconfirmed")
          : outcome.uncertain
            ? outcome.member
              ? t("aurotroneId.approvalMemberUncertain", { member: outcome.member.name })
              : t("aurotroneId.error_approval")
            : openAuroIdUiError(outcome.error, "approval").message;
        showToast({ severity: "error", message });
      };
      return (
        <aurotrone-modal-dialog
          class="aurotrone-id-owner-dialog aurotrone-id-owner-dialog--approval"
          label={t("aurotroneId.approveNewDevice")}
          onModal-cancel={() => modal.finish(undefined)}
        >
          <div ref={motion.card} class="exec-approval-card aurotrone-id-devices">
            <h2 class="aurotrone-id-devices__title">
              <Show when={projection?.read().hostname} fallback={t("aurotroneId.approveNewDevice")}>
                {(hostname) =>
                  t("aurotroneId.approveNewDeviceFor", { auro: auroNameFromHostname(hostname()) })
                }
              </Show>
            </h2>
            <IconButton
              class="aurotrone-id-devices__close"
              icon="x"
              label={t("common.close")}
              tooltip={false}
              onClick={() => modal.finish(undefined)}
            />
            <Show when={!owner}>
              <p class="callout info aurotrone-id-owner-enter">
                {t("aurotroneId.approvalRequiresKey")}
              </p>
            </Show>
            <Show when={projection?.read().error}>
              {(message) => (
                <div class="aurotrone-id-devices__error aurotrone-id-owner-enter" role="alert">
                  <AurotroneIdErrorMessage error={openAuroIdUiError(message(), "approvalRead")} />
                  <Show when={!projection?.read().requests.some((request) => request.uncertain)}>
                    <aurotrone-modal-actions class="exec-approval-actions">
                      <button type="button" class="btn primary" onClick={() => owner?.retry()}>
                        {t("common.retry")}
                      </button>
                    </aurotrone-modal-actions>
                  </Show>
                </div>
              )}
            </Show>
            <Show
              when={owner && !projection?.read().error && projection?.read().requests.length === 0}
            >
              <p class="aurotrone-id-devices__description aurotrone-id-approval__empty aurotrone-id-owner-enter">
                {t("aurotroneId.approvalEmpty")}
              </p>
            </Show>
            <For each={projection?.read().requests ?? []} keyed={(request) => request.id}>
              {(request) => (
                <ApprovalRow
                  request={request()}
                  auro={
                    auroNameFromHostname(projection?.read().hostname ?? "") ||
                    t("aurotroneId.yourAuro")
                  }
                  onDecide={(...args) => void decide(...args)}
                  onClose={() => modal.finish(undefined)}
                  onDevices={() => {
                    modal.finish(undefined);
                    params.onDevices();
                  }}
                />
              )}
            </For>
          </div>
        </aurotrone-modal-dialog>
      );
    });
  });
}
