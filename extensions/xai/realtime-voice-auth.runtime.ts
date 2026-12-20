import { resolveAgentDir } from "aurotrone/plugin-sdk/agent-scope-runtime";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/provider-auth";
import { resolveApiKeyForProvider } from "aurotrone/plugin-sdk/provider-auth-runtime";
import { normalizeOptionalString } from "aurotrone/plugin-sdk/string-coerce-runtime";

export async function resolveXaiRealtimeApiKey(
  configApiKey: string | undefined,
  cfg: AurotroneConfig | undefined,
  agentId?: string,
): Promise<string> {
  const direct =
    normalizeOptionalString(configApiKey) ?? normalizeOptionalString(process.env.XAI_API_KEY);
  if (direct) {
    return direct;
  }
  const auth = await resolveApiKeyForProvider({
    provider: "xai",
    cfg,
    ...(cfg && agentId ? { agentDir: resolveAgentDir(cfg, agentId) } : {}),
  });
  const oauthKey = normalizeOptionalString(auth?.apiKey);
  if (oauthKey) {
    return oauthKey;
  }
  throw new Error(
    "xAI credentials missing for realtime voice. Sign in with `aurotrone onboard --auth-choice xai-oauth`, run `aurotrone onboard --auth-choice xai-api-key`, or set XAI_API_KEY.",
  );
}
