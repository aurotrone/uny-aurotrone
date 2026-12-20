import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { normalizeSecretInputString, resolveSecretInputRef } from "../config/types.secrets.js";
import { resolveSecretRefString } from "../secrets/resolve.js";

function formatSecretResolutionError(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return String(error);
}

export async function resolveSetupSecretInputString(params: {
  config: AurotroneConfig;
  value: unknown;
  path: string;
  env?: NodeJS.ProcessEnv;
}): Promise<string | undefined> {
  const { ref } = resolveSecretInputRef({
    value: params.value,
    defaults: params.config.secrets?.defaults,
  });
  if (ref) {
    try {
      return await resolveSecretRefString(ref, {
        config: params.config,
        env: params.env ?? process.env,
      });
    } catch (error) {
      throw new Error(
        `${params.path}: failed to resolve SecretRef "${ref.source}:${ref.provider}:${ref.id}": ${formatSecretResolutionError(error)}`,
        { cause: error },
      );
    }
  }

  return normalizeSecretInputString(params.value);
}
