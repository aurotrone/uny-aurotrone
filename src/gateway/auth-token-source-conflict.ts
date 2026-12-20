import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { normalizeSecretInputString, resolveSecretInputRef } from "../config/types.secrets.js";

const GATEWAY_ENV_TOKEN = "AUROTRONE_GATEWAY_TOKEN";
const GATEWAY_SERVICE_KIND = "gateway";

export function resolveGatewayAuthTokenSourceConflict(params: {
  cfg: AurotroneConfig;
  env: NodeJS.ProcessEnv;
}): {
  checkId: "gateway.env_token_overrides_config";
  severity: "warn";
  title: string;
  detail: string;
  remediation: string;
  diagnostic: string;
} | null {
  const envToken = normalizeOptionalString(params.env.AUROTRONE_GATEWAY_TOKEN);
  if (!envToken) {
    return null;
  }

  if (params.env.AUROTRONE_SERVICE_KIND?.trim() === GATEWAY_SERVICE_KIND) {
    return null;
  }

  if (params.cfg.gateway?.mode === "remote") {
    return null;
  }

  const authMode = params.cfg.gateway?.auth?.mode;
  if (authMode === "password" || authMode === "none" || authMode === "trusted-proxy") {
    return null;
  }

  const tokenInput = params.cfg.gateway?.auth?.token;
  const { ref } = resolveSecretInputRef({
    value: tokenInput,
    defaults: params.cfg.secrets?.defaults,
  });
  if (ref?.source === "env" && ref.id === GATEWAY_ENV_TOKEN) {
    return null;
  }

  const configToken = ref ? undefined : normalizeSecretInputString(tokenInput);
  if (!ref && !configToken) {
    return null;
  }
  if (configToken === envToken) {
    return null;
  }

  const title = `${GATEWAY_ENV_TOKEN} conflicts with gateway.auth.token`;
  const detail =
    `${GATEWAY_ENV_TOKEN} is set while gateway.auth.token uses a different configured source. ` +
    "Configured local Gateway clients and the managed gateway service prefer gateway.auth.token. " +
    "Environment credentials remain active for explicit environment URL and node-host targets, " +
    "so a stale value can still authenticate against the wrong target.";
  const remediation =
    `Remove ${GATEWAY_ENV_TOKEN} from the shell, ~/.aurotrone/.env, or launchctl env if gateway.auth.token is intended, ` +
    `or point gateway.auth.token at \${${GATEWAY_ENV_TOKEN}} if the environment variable should supply the token.`;

  return {
    checkId: "gateway.env_token_overrides_config",
    severity: "warn",
    title,
    detail,
    remediation,
    diagnostic: `${title}. ${remediation}`,
  };
}
