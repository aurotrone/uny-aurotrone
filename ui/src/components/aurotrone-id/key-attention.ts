import type { ApplicationContext } from "../../app/context-types.ts";
import { gatewayPresentationScope } from "../../app/gateway-presentation-scope.ts";
import { t } from "../../i18n/index.ts";
import { openAuroIdAccount } from "../../lib/aurotrone-id/account.ts";
import type { AurotroneIdStatusResult } from "../../lib/aurotrone-id/types.ts";
import { showToast } from "../../lib/toast.ts";
import { showMoveKeysDialog } from "./move-keys-dialog.tsx";

export async function openSidebarKeyRecovery(context: ApplicationContext): Promise<void> {
  const client = context.gateway.snapshot.client;
  if (!client || !context.config.current.aurotroneIdEnabled) {
    return;
  }
  const revision = context.gateway.connectionRevision;
  const scope = gatewayPresentationScope(context.gateway);
  const status = await client.request<AurotroneIdStatusResult>("aurotroneId.status", {});
  if (
    context.gateway.snapshot.client !== client ||
    context.gateway.connectionRevision !== revision ||
    gatewayPresentationScope(context.gateway) !== scope ||
    context.gateway.snapshot.phase !== "connected" ||
    !context.config.current.aurotroneIdEnabled ||
    status.channel !== "local_operator" ||
    status.status.state === "off" ||
    !status.link.linked ||
    !status.link.hostname
  ) {
    return;
  }
  const signedIn = openAuroIdAccount();
  if (!signedIn) {
    showToast({ severity: "info", message: t("aurotroneId.keyRecoverySignIn") });
    return;
  }
  await showMoveKeysDialog({ client, signedIn, hostname: status.link.hostname });
}
