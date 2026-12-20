import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import { isAurotroneIdEnabled } from "../../shared/aurotrone-id-policy.js";
import type { ResetImpact } from "../../shared/aurotrone-id-reset.js";
import { resolveAurotroneIdClientChannel } from "../aurotrone-id/channel.js";
import { resetSchedulePreview } from "../aurotrone-id/reset-schedule-preview.js";
import { readGatewayRequestMutationAuthority } from "./session-mutation-guards.js";
import type { GatewayRequestHandlerOptions } from "./types.js";

function refuse(opts: GatewayRequestHandlerOptions, code: string, detail: string) {
  opts.respond(
    false,
    undefined,
    errorShape(ErrorCodes.INVALID_REQUEST, detail, { details: { code } }),
  );
}

/** Full reset of remote trust. Only the computer running this auro can start or follow one. */
export async function handleAurotroneIdReset(opts: GatewayRequestHandlerOptions): Promise<void> {
  const service = opts.context.aurotroneIdService;
  if (!isAurotroneIdEnabled(opts.context.getRuntimeConfig().gateway?.aurotroneId) || !service) {
    opts.respond(false, undefined, errorShape(ErrorCodes.UNAVAILABLE, "Aurotrone ID is off"));
    return;
  }
  if (resolveAurotroneIdClientChannel(opts.client) !== "local_operator") {
    refuse(opts, "not_local", "Reset remote access only works on the computer running this auro");
    return;
  }
  const authority = readGatewayRequestMutationAuthority(opts);
  const live = await service.liveAuthority();
  if (!live?.reset.available()) {
    refuse(opts, "not_available", "Reset remote access needs Aurotrone ID v2 with Discovery");
    return;
  }
  const { action } = opts.params;
  try {
    switch (action) {
      case "preview": {
        const impact = await service.resetImpact("local_operator");
        if ("ok" in impact && !impact.ok) {
          refuse(opts, impact.code ?? "refused", impact.detail ?? "Reset preview refused");
          return;
        }
        const preview: ResetImpact = {
          ...impact,
          scheduledWork: resetSchedulePreview(
            impact.scheduledWork,
            opts.context.cron.getLoadedJobs(),
          ),
        };
        opts.respond(true, { impact: preview });
        return;
      }
      case "start":
        authority.assertCurrent();
        opts.respond(true, await live.reset.start(() => authority.assertCurrent()));
        return;
      case "status":
        opts.respond(true, live.reset.status());
        return;
      case "cancel":
        authority.assertCurrent();
        opts.respond(true, { cancelled: live.reset.cancel() });
        return;
      default:
        refuse(opts, "malformed", `unknown action ${String(action)}`);
    }
  } catch (error) {
    refuse(opts, "failed", error instanceof Error ? error.message : String(error));
  }
}
