import type { GatewayBrowserClient } from "../../api/gateway.ts";
import type { ApplicationGateway } from "../../app/gateway.ts";
import { retryControlUiImport } from "../../app/stale-chunk-reload.ts";
import { registerAurotroneIdEnglish } from "../../i18n/locales/en-aurotrone-id.ts";
import { registerEnglishCatalog, t } from "../reactive/i18n.ts";
import { showToast } from "../toast.ts";
import { openAuroIdUiError } from "./ui-error.ts";

export function bindOwnerApprovalNotifications(gateway: ApplicationGateway) {
  registerEnglishCatalog(registerAurotroneIdEnglish);
  let disposed = false;
  let stop = () => {};
  const failed = (error: unknown) =>
    showToast({ severity: "error", message: openAuroIdUiError(error, "open").message });
  const openDevices = (client: GatewayBrowserClient) => {
    if (disposed) {
      return;
    }
    void retryControlUiImport(() => import("../../components/aurotrone-id/owner-devices-dialog.tsx"))
      .then(({ showOwnerDevicesDialog }) =>
        disposed ? undefined : showOwnerDevicesDialog({ client }),
      )
      .catch(failed);
  };
  const openApproval = (client: GatewayBrowserClient) => {
    if (disposed) {
      return;
    }
    void retryControlUiImport(
      () => import("../../components/aurotrone-id/owner-approval-dialog.tsx"),
    )
      .then(({ showOwnerApprovalDialog }) => {
        if (!disposed) {
          void showOwnerApprovalDialog({ client, onDevices: () => openDevices(client) });
        }
      })
      .catch(failed);
  };
  void import("./owner-approval-lifetime.ts")
    .then(({ bindOwnerApproval }) => {
      if (disposed) {
        return;
      }
      stop = bindOwnerApproval(
        gateway,
        (client, request) =>
          showToast({
            severity: "info",
            message: request.member
              ? t("aurotroneId.approvalMemberClaim", { member: request.member.name })
              : t("aurotroneId.approvalNotice"),
            actionLabel: t("aurotroneId.approveNewDevice"),
            durationMs: 30_000,
            onAction: () => openApproval(client),
          }),
        (client, device) =>
          showToast({
            severity: "warning",
            message: device
              ? t("aurotroneId.kitUsedNotice", { device })
              : t("aurotroneId.kitUsedNoticeUnknown"),
            description: t("aurotroneId.kitUsedNoticeBody"),
            actionLabel: t("aurotroneId.yourDevices"),
            durationMs: 30_000,
            onAction: () => openDevices(client),
          }),
        (use) =>
          showToast({
            severity: "info",
            message: use
              ? t("aurotroneId.memberKitUsedNotice", { name: use.memberName })
              : t("aurotroneId.memberDeviceAddedNotice"),
            description: use
              ? t("aurotroneId.memberKitUsedNoticeBody", { device: use.deviceLabel })
              : t("aurotroneId.memberDeviceAddedNoticeBody"),
            durationMs: 30_000,
          }),
      );
    })
    .catch((error: unknown) => {
      if (!disposed) {
        failed(error);
      }
    });
  return () => {
    disposed = true;
    stop();
  };
}
