import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { callGatewayCli, type CallGatewayOptions } from "../gateway/call.js";
import { ADMIN_SCOPE } from "../gateway/operator-scopes.js";
import { getAsyncWorkSignal } from "../shared/async-work-scope.js";

export async function requestOnboardingWelcome(
  config: AurotroneConfig,
  connection?: Pick<
    CallGatewayOptions,
    "url" | "expectUrl" | "token" | "password" | "tlsFingerprint" | "localPortOverride"
  >,
): Promise<string | null> {
  const signal = getAsyncWorkSignal();
  try {
    const welcome = await callGatewayCli<{ sessionKey: string | null }>({
      config,
      ...connection,
      method: "aurotrone.setup.welcome",
      params: {},
      scopes: [ADMIN_SCOPE],
      ignoreEnvUrlOverride: true,
      signal,
    });
    return welcome.sessionKey;
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}
