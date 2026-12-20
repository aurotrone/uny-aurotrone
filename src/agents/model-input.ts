import type { ProviderModel } from "@aurotrone/ai/provider-types";
import {
  findConfiguredProviderModel,
  resolveMergedModelProviderConfig,
} from "../config/model-provider-config.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { createProviderModelCatalogIdNormalizer } from "../plugins/provider-model-routes.js";
import type { ProviderRuntimeModel } from "../plugins/provider-runtime-model.types.js";
import { modelTransportRoutesPhysicallyMatch } from "./model-compat-catalog.js";
import { splitTrailingAuthProfile } from "./model-ref-profile.js";

const endpointInput = Symbol.for("aurotrone.internal.endpoint-input.v1");

type ConfiguredModelRef = {
  cfg?: AurotroneConfig;
  provider: string;
  modelId: string;
  api?: string;
};

function configuredInput(params: ConfiguredModelRef) {
  const providerConfig = resolveMergedModelProviderConfig(params.cfg, params.provider);
  const model = findConfiguredProviderModel(
    providerConfig,
    params.provider,
    splitTrailingAuthProfile(params.modelId).model,
    createProviderModelCatalogIdNormalizer(params.provider),
  );
  return {
    api: model?.api ?? providerConfig?.api,
    baseUrl: model?.baseUrl ?? providerConfig?.baseUrl,
    modalities: model?.input,
  };
}

export function configuredModelSupportsNativeVideo(params: ConfiguredModelRef): boolean {
  const configured = configuredInput(params);
  return (
    (params.api ?? configured.api) === "openai-completions" &&
    (configured.modalities?.includes("video") ?? false)
  );
}

export function resolveAttemptProviderInput(
  model: Pick<ProviderRuntimeModel, "id" | "provider" | "api" | "baseUrl" | "input"> & {
    [endpointInput]?: ReturnType<typeof configuredInput>;
  },
  cfg?: AurotroneConfig,
): ProviderModel["input"] | undefined {
  const ref = { cfg, provider: model.provider, modelId: model.id, api: model.api };
  if (model.api === "openai-responses") {
    const endpoint = model[endpointInput] ?? configuredInput(ref);
    return endpoint.modalities?.includes("audio") &&
      modelTransportRoutesPhysicallyMatch(model, endpoint)
      ? [...model.input, "audio"]
      : undefined;
  }
  return model.api === "openai-completions" && configuredModelSupportsNativeVideo(ref)
    ? [...model.input, "video"]
    : undefined;
}
