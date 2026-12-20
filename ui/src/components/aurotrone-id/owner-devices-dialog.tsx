import "./owner-devices-dialog.css";
import { createMemo, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import {
  displayFingerprint,
  fingerprint,
} from "../../../../packages/aurotrone-id-protocol/src/index.ts";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { registerAurotroneIdDialogsEnglish } from "../../i18n/locales/en-aurotrone-id-dialogs.ts";
import { registerAurotroneIdEnglish } from "../../i18n/locales/en-aurotrone-id.ts";
import { openAuroIdFeatureSignal } from "../../lib/aurotrone-id/feature-lifetime.ts";
import {
  approverOf,
  devicesApprovedBy,
  signOwnerDeviceRevocation,
  thisOwnerDevice,
} from "../../lib/aurotrone-id/owner-devices.ts";
import type {
  AurotroneIdStatusResult,
  AurotroneIdOwnerDevice,
  AurotroneIdPeopleLink,
} from "../../lib/aurotrone-id/types.ts";
import { openAuroIdUiError, type AurotroneIdUiError } from "../../lib/aurotrone-id/ui-error.ts";
import { getLocale, registerEnglishCatalog, t } from "../../lib/reactive/i18n.ts";
import { showToast } from "../../lib/toast.ts";
import { withPromiseModalHost } from "../promise-modal-host.ts";
import { IconButton } from "../solid/icon-button.tsx";
import { Icon } from "../solid/icon.tsx";
import { AurotroneIdErrorMessage } from "./error-message.tsx";
import { showOwnerApprovalDialog } from "./owner-approval-dialog.tsx";
import { createOwnerDialogMotion } from "./owner-dialog-motion.ts";

registerEnglishCatalog(registerAurotroneIdDialogsEnglish);
registerEnglishCatalog(registerAurotroneIdEnglish);

type Link = AurotroneIdPeopleLink;

async function readLink(client: GatewayBrowserClient): Promise<Link> {
  return (await client.request<{ link: Link }>("aurotroneId.people", {})).link;
}

async function ownerFingerprint(link: Link): Promise<string | null> {
  try {
    // SAFETY: fingerprint rejects a malformed key, which the catch below turns into null.
    return link.rootPub ? displayFingerprint(await fingerprint(link.rootPub as never)) : null;
  } catch {
    return null;
  }
}

function DeviceRow(props: {
  device: AurotroneIdOwnerDevice;
  isThisBrowser: boolean;
  approver: ReturnType<typeof approverOf>;
  approved: AurotroneIdOwnerDevice[];
  canRevoke: boolean;
  busy: boolean;
  confirming: boolean;
  morph: (element: HTMLElement) => void;
  registerElement: (element: HTMLDivElement) => () => void;
  onConfirm: (confirming: boolean) => void;
  onRevoke: () => void;
}) {
  let rowElement: HTMLDivElement | undefined;
  onSettled(() => props.registerElement(rowElement!));
  const explanation = createMemo(() => {
    const message =
      props.approved.length > 0
        ? t("aurotroneId.revokeCascade", {
            device: props.device.label,
            devices: props.approved.map((device) => device.label).join(", "),
          })
        : t("aurotroneId.revokeOne", { device: props.device.label });
    const sentences = [
      ...new Intl.Segmenter(getLocale(), { granularity: "sentence" }).segment(message),
    ];
    const recoveryStart = sentences.at(-1)?.index ?? 0;
    const node = props.device.nodePeerKey
      ? [t("aurotroneId.revokeNode", { device: props.device.label })]
      : [];
    return recoveryStart
      ? [message.slice(0, recoveryStart), ...node, message.slice(recoveryStart)]
      : [message, ...node];
  });
  return (
    <div
      ref={(element) => {
        rowElement = element;
        props.morph(element);
      }}
      role="listitem"
      class={[
        "row aurotrone-id-devices__row",
        { "aurotrone-id-devices__row--confirming": props.confirming },
      ]}
    >
      <div class="stack aurotrone-id-devices__text">
        <strong class="aurotrone-id-devices__label">
          <span class="aurotrone-id-devices__name" title={props.device.label}>
            {props.device.label}
          </span>
        </strong>
        <div class="muted aurotrone-id-devices__hint">
          {props.device.peerKeys.length > 0
            ? t("aurotroneId.deviceRemote")
            : t("aurotroneId.deviceLocal")}
          {" · "}
          {props.approver.kind === "kit"
            ? t("aurotroneId.approvedByKit")
            : props.approver.kind === "device"
              ? t("aurotroneId.approvedByDevice", { device: props.approver.label })
              : t("aurotroneId.approvedByRemoved")}
        </div>
      </div>
      <Show when={props.device.nodePeerKey}>
        <span class="chip">{t("aurotroneId.runsTools")}</span>
      </Show>
      <Show when={props.isThisBrowser}>
        <span class="chip">{t("aurotroneId.thisBrowser")}</span>
      </Show>
      <Show when={props.canRevoke && !props.isThisBrowser}>
        <Show
          when={props.confirming}
          fallback={
            <button
              type="button"
              class="aurotrone-id-devices__revoke"
              disabled={props.busy}
              onClick={() => props.onConfirm(true)}
            >
              {t("aurotroneId.revoke")}
            </button>
          }
        >
          <div class="aurotrone-id-devices__confirmation aurotrone-id-owner-enter">
            <div role="note">
              <For each={explanation()}>{(sentence) => <p>{sentence}</p>}</For>
            </div>
            <aurotrone-modal-actions>
              <button
                type="button"
                class="btn btn--sm"
                disabled={props.busy}
                onClick={() => props.onConfirm(false)}
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                class="btn btn--sm danger aurotrone-id-devices__confirm-revoke"
                disabled={props.busy}
                onClick={() => props.onRevoke()}
              >
                {t("aurotroneId.revokeConfirm", { device: props.device.label })}
              </button>
            </aurotrone-modal-actions>
          </div>
        </Show>
      </Show>
    </div>
  );
}

export function showOwnerDevicesDialog(params: { client: GatewayBrowserClient }): Promise<void> {
  const lifetime = { signal: openAuroIdFeatureSignal(), value: undefined };
  return withPromiseModalHost<void>(lifetime, (modal) => {
    modal.render(() => {
      const [link, setLink] = createSignal<Link | null>(null);
      const [ownPub, setOwnPub] = createSignal<string | null>(null);
      const [ownerFp, setOwnerFp] = createSignal<string | null>(null);
      const [localOperator, setLocalOperator] = createSignal(false);
      const [remoteOwner, setRemoteOwner] = createSignal(false);
      const [busy, setBusy] = createSignal(false);
      const [confirming, setConfirming] = createSignal<string | null>(null);
      const [securityOpen, setSecurityOpen] = createSignal(false);
      const securityId = createUniqueId();
      const [error, setError] = createSignal<AurotroneIdUiError | null>(null);
      const motion = createOwnerDialogMotion();
      const rowElements = new Map<string, HTMLDivElement>();
      let revocationPending = false;
      const refresh = async () => {
        try {
          const [next, status] = await Promise.all([
            readLink(params.client),
            params.client.request<AurotroneIdStatusResult>("aurotroneId.status", {}),
          ]);
          setLocalOperator(status.channel === "local_operator" && next.linked);
          setRemoteOwner(status.channel === "tunnel" && status.owner === true && next.linked);
          setOwnPub((await thisOwnerDevice(next).catch(() => undefined))?.devicePub ?? null);
          setOwnerFp(await ownerFingerprint(next));
          if (revocationPending && !modal.settled) {
            const remaining = new Set(next.ownerDevices?.map((device) => device.devicePub));
            await motion.collapse(
              [...rowElements].filter(([key]) => !remaining.has(key)).map(([, row]) => row),
            );
          }
          setLink(next);
          if (!next.ownerDevices?.some((device) => device.devicePub === confirming())) {
            setConfirming(null);
          }
        } catch (failure) {
          setError(openAuroIdUiError(failure, "devices"));
        }
      };
      const revoke = async (device: AurotroneIdOwnerDevice) => {
        const current = link();
        if (!current || revocationPending) {
          return;
        }
        revocationPending = true;
        setBusy(true);
        setError(null);
        try {
          const statement = await signOwnerDeviceRevocation(current, device);
          await params.client.request("aurotroneId.authority", { action: "submit", statement });
        } catch (failure) {
          if (!modal.settled) {
            showToast({ severity: "error", message: openAuroIdUiError(failure, "remove").message });
          }
        } finally {
          await refresh();
          revocationPending = false;
          setBusy(false);
        }
      };
      onSettled(() => {
        void refresh();
      });
      const devices = createMemo(() => {
        const current = ownPub();
        return (link()?.ownerDevices ?? []).toSorted(
          (a, b) => Number(b.devicePub === current) - Number(a.devicePub === current),
        );
      });
      return (
        <aurotrone-modal-dialog
          class="aurotrone-id-owner-dialog aurotrone-id-owner-dialog--devices"
          label={t("aurotroneId.yourDevices")}
          description={t("aurotroneId.yourDevicesBody")}
          onModal-cancel={() => modal.finish(undefined)}
        >
          <div ref={motion.card} class="exec-approval-card aurotrone-id-devices">
            <h2 class="exec-approval-title aurotrone-id-devices__title">
              {t("aurotroneId.yourDevices")}
            </h2>
            <IconButton
              class="aurotrone-id-devices__close"
              icon="x"
              label={t("common.close")}
              tooltip={false}
              onClick={() => modal.finish(undefined)}
            />
            <p class="aurotrone-id-devices__description">{t("aurotroneId.yourDevicesBody")}</p>
            <Show when={error()}>
              {(message) => (
                <div class="aurotrone-id-devices__error aurotrone-id-owner-enter" role="alert">
                  <AurotroneIdErrorMessage error={message()} />
                </div>
              )}
            </Show>
            <div
              class={[
                "list aurotrone-id-devices__list",
                { "aurotrone-id-owner-enter": devices().length > 0 },
              ]}
              role="list"
              tabindex={0}
              aria-label={t("aurotroneId.yourDevices")}
            >
              <For each={devices()} keyed={(device) => device.devicePub}>
                {(device) => (
                  <DeviceRow
                    device={device()}
                    isThisBrowser={device().devicePub === ownPub()}
                    approver={approverOf(devices(), device())}
                    approved={
                      confirming() === device().devicePub
                        ? devicesApprovedBy(devices(), device())
                        : []
                    }
                    canRevoke={Boolean(ownPub())}
                    busy={busy()}
                    confirming={confirming() === device().devicePub}
                    morph={motion.section}
                    registerElement={(element) => {
                      const initialDevicePub = device().devicePub;
                      rowElements.set(initialDevicePub, element);
                      return () => {
                        rowElements.delete(initialDevicePub);
                      };
                    }}
                    onConfirm={(value) => setConfirming(value ? device().devicePub : null)}
                    onRevoke={() => void revoke(device())}
                  />
                )}
              </For>
            </div>
            <div
              ref={motion.section}
              id={securityId}
              class={["aurotrone-id-devices__kit", { "aurotrone-id-owner-enter": securityOpen() }]}
              hidden={!securityOpen()}
            >
              <Show when={ownerFp()}>
                {(fp) => (
                  <>
                    <dl>
                      <dt>{t("aurotroneId.kitOwnerFingerprint")}</dt>
                      <dd>{fp()}</dd>
                    </dl>
                    <p>{t("aurotroneId.recoveryKitLine")}</p>
                  </>
                )}
              </Show>
            </div>
            <div class="aurotrone-id-devices__footer aurotrone-id-owner-enter">
              <Show when={ownerFp()}>
                <button
                  type="button"
                  class="aurotrone-id-devices__security"
                  aria-expanded={securityOpen() ? "true" : "false"}
                  aria-controls={securityId}
                  onClick={() => setSecurityOpen((open) => !open)}
                >
                  {t("aurotroneId.securityDetails")}
                  <Icon name="chevronDown" />
                </button>
              </Show>
              <Show when={remoteOwner()}>
                <aurotrone-modal-actions>
                  <a class="btn primary" href="/_loader/?stay=1&view=approve">
                    {t("aurotroneId.approveNewDevice")}
                  </a>
                </aurotrone-modal-actions>
              </Show>
              <Show when={localOperator() && ownPub()}>
                <aurotrone-modal-actions>
                  <button
                    type="button"
                    class="btn primary"
                    onClick={() => {
                      modal.finish(undefined);
                      void showOwnerApprovalDialog({
                        client: params.client,
                        onDevices: () => void showOwnerDevicesDialog(params),
                      });
                    }}
                  >
                    {t("aurotroneId.approveNewDevice")}
                  </button>
                </aurotrone-modal-actions>
              </Show>
            </div>
          </div>
        </aurotrone-modal-dialog>
      );
    });
  });
}
