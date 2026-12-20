import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import type { AurotroneIdService } from "../aurotrone-id/service.js";
import type { GatewayRequestHandlerOptions } from "./types.js";

const REBIND_STEPS = {
  rebind_prepare: "prepare",
  rebind_commit: "commit",
  rebind_cancel: "cancel",
} as const;
const WHAT = { rebind: "Move to new keys", unlink: "Unlink from Aurotrone ID" } as const;

export async function handleAurotroneIdMachineAction(
  opts: GatewayRequestHandlerOptions,
  service: AurotroneIdService,
  channel: "local_operator" | "tunnel" | undefined,
  params: Record<string, unknown>,
): Promise<void> {
  const action = String(params.action);
  const refuse = (result: { code: string; detail: string }) =>
    opts.respond(
      false,
      undefined,
      errorShape(ErrorCodes.INVALID_REQUEST, result.detail, { details: { code: result.code } }),
    );
  const rebindStep = Object.entries(REBIND_STEPS).find(([name]) => name === action)?.[1];
  if (!rebindStep && action !== "unlink_preview" && action !== "unlink") {
    refuse({ code: "malformed", detail: `unknown action ${action}` });
    return;
  }
  if (channel !== "local_operator") {
    refuse({
      code: "not_local_operator",
      detail: `${WHAT[rebindStep ? "rebind" : "unlink"]} only works on the computer running this auro`,
    });
    return;
  }
  const code =
    typeof params.code === "string" && params.code.trim() ? params.code.trim() : undefined;
  const result = rebindStep
    ? await service.rebind(rebindStep, channel, { binding: params.binding, code })
    : action === "unlink"
      ? await service.unlink.run(channel, params.auroId)
      : await service.unlink.preview(channel);
  if ("ok" in result && !result.ok) {
    refuse(result);
    return;
  }
  opts.respond(true, result);
}
