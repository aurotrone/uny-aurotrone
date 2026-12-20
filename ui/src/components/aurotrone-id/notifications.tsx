import { onSettled } from "solid-js";
import { startAurotroneIdFeatureLifetime } from "../../lib/aurotrone-id/feature-lifetime.ts";
import { bindOwnerApprovalNotifications } from "../../lib/aurotrone-id/owner-approval-notifications.ts";
import { useApplication } from "../../lib/reactive/context.ts";
import { bindJoinRequestPrompt } from "./join-request-prompt.tsx";
import { bindOwnerAlertLink } from "./owner-alert-link.ts";

export function AurotroneIdNotifications() {
  const context = useApplication();
  onSettled(() => {
    const end = startAurotroneIdFeatureLifetime();
    const unbind = bindOwnerApprovalNotifications(context.gateway);
    const unbindJoinRequests = bindJoinRequestPrompt(context);
    const unbindAlertLink = bindOwnerAlertLink(context);
    return () => {
      unbindAlertLink();
      unbindJoinRequests();
      unbind();
      end();
    };
  });
  return null;
}
