import type { ApplicationContext } from "../../app/context.ts";
import { readGatewayOperatorAccess } from "../../app/operator-access.ts";
import { isGatewayMethodAdvertised } from "../gateway-methods.ts";

export function canInviteNewFromMentions(context: ApplicationContext): boolean {
  const snapshot = context.gateway.snapshot;
  return (
    context.config.current.aurotroneIdEnabled === true &&
    readGatewayOperatorAccess(snapshot).canAdmin &&
    (isGatewayMethodAdvertised(snapshot, "aurotroneId.membership") === true ||
      isGatewayMethodAdvertised(snapshot, "aurotroneId.authority") === true) &&
    isGatewayMethodAdvertised(snapshot, "session.members.setAccess") === true
  );
}
