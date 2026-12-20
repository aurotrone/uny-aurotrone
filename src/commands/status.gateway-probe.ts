import type { AurotroneConfig } from "../config/types.aurotrone.js";
import {
  resolveGatewayProbeAuthSafeWithSecretInputs,
  resolveGatewayProbeTarget,
} from "../gateway/probe-auth.js";

export async function resolveGatewayProbeAuthResolution(
  cfg: AurotroneConfig,
  env: NodeJS.ProcessEnv = process.env,
) {
  const target = resolveGatewayProbeTarget(cfg);
  return resolveGatewayProbeAuthSafeWithSecretInputs({
    cfg,
    mode: target.mode,
    env,
  });
}
