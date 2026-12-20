import type { Channel } from "../../../packages/aurotrone-id-protocol/src/index.js";
import type { GatewayAurotroneIdConfig } from "../../config/types.gateway.js";
import { isAurotroneIdEnabled } from "../../shared/aurotrone-id-policy.js";
import type { AuthorityRefusal } from "./authority-result.js";
import type { createServiceGatewayKey } from "./service-gateway-key.js";

export type AuroNameRequest = { enrollmentCode?: string; name?: string };

export type AuroNameCheck = {
  name: string;
  accountTag: string;
  hostname: string;
  available: boolean;
};

const refusal = (code: string, detail: string): AuthorityRefusal => ({ ok: false, code, detail });

export async function checkAuroName(params: {
  channel: Channel | undefined;
  request: AuroNameRequest;
  config: GatewayAurotroneIdConfig | undefined;
  signal: AbortSignal;
  gatewayKey: ReturnType<typeof createServiceGatewayKey>;
}): Promise<AuroNameCheck | AuthorityRefusal> {
  const { channel, request, config, signal } = params;
  if (channel !== "local_operator") {
    return refusal("not_local_operator", "Make reachable only works on this machine");
  }
  if (!isAurotroneIdEnabled(config) || !config?.loaderDomain || !config.discoveryUrl) {
    return refusal("unconfigured", "set gateway.aurotroneId.loaderDomain and discoveryUrl first");
  }
  if (!request.enrollmentCode || !request.name) {
    return refusal("malformed", "a link code and a auro name are required");
  }
  const { createDiscoveryClient } = await import("./discovery-client.js");
  const key = await params.gatewayKey.tryLoad();
  if (!key.ok) {
    return refusal(key.refused.reason, key.refused.message);
  }
  if (signal.aborted) {
    return refusal("off", "remote access was turned off");
  }
  const client = createDiscoveryClient({
    baseUrl: config.discoveryUrl,
    signer: key.signer,
    signal,
  });
  try {
    const checked = await client.checkAuroName(request.enrollmentCode, request.name);
    if (checked.hostname !== `${checked.name}-${checked.account_tag}.${config.loaderDomain}`) {
      return refusal("wrong_domain", `Discovery offered ${checked.hostname}`);
    }
    return {
      name: checked.name,
      accountTag: checked.account_tag,
      hostname: checked.hostname,
      available: checked.available,
    };
  } catch (error) {
    // SAFETY: code is optional and falls back to "unavailable" when absent.
    const code = (error as { code?: string }).code ?? "unavailable";
    return refusal(code, error instanceof Error ? error.message : String(error));
  }
}
