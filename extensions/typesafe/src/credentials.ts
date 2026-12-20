import { findNormalizedProviderValue } from "aurotrone/plugin-sdk/model-ref-parse";
import type { AurotronePluginApi } from "aurotrone/plugin-sdk/plugin-entry";
import { resolveSecretInputString } from "aurotrone/plugin-sdk/secret-input";
import { getPreparedPluginSecretInput } from "aurotrone/plugin-sdk/secret-input-runtime";
import { providerBaseUrl, runtimeConfig, type RuntimeConfig } from "./config.js";

export function resolveRuntimeConfig(
  snapshot: ReturnType<AurotronePluginApi["runtime"]["config"]["current"]>,
): RuntimeConfig {
  const configured = snapshot.plugins?.entries?.typesafe?.config;
  const provider = findNormalizedProviderValue(snapshot.models?.providers, "typesafe");
  if (provider) {
    const { timeoutMs } = runtimeConfig({ timeoutMs: configured?.timeoutMs });
    const credential = resolveSecretInputString({
      value: provider.apiKey,
      defaults: snapshot.secrets?.defaults,
      path: "models.providers.typesafe.apiKey",
      mode: "inspect",
    });
    return {
      baseUrl: providerBaseUrl(provider.baseUrl),
      providerConfig: provider,
      apiKey: credential.value,
      credentialsUnavailable: credential.status === "configured_unavailable",
      timeoutMs: provider.timeoutSeconds === undefined ? timeoutMs : provider.timeoutSeconds * 1000,
    };
  }
  const validated = runtimeConfig(configured);
  if (validated.baseUrl) {
    return validated;
  }
  const prepared = getPreparedPluginSecretInput("typesafe", "apiKey");
  return { ...validated, apiKey: prepared.value };
}
