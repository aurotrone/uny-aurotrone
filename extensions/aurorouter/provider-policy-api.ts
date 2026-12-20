import type { ProviderRuntimeModel } from "aurotrone/plugin-sdk/plugin-entry";
import type {
  ProviderFastModePolicyContext,
  ProviderNativeWebSearchPolicyContext,
  ProviderResponseModelEquivalenceContext,
} from "aurotrone/plugin-sdk/provider-model-types";
import {
  asOptionalRecord,
  normalizeTrimmedStringList,
} from "aurotrone/plugin-sdk/string-coerce-runtime";

export const AUROROUTER_ROUTE_METADATA_KEY = "aurorouterRoute";

export function isResponseModelEquivalent(params: ProviderResponseModelEquivalenceContext) {
  if (params.provider.trim().toLowerCase() !== "aurorouter") {
    return false;
  }
  const separator = params.requestedModelId.indexOf("/");
  const upstream = separator > 0 ? params.requestedModelId.slice(separator + 1) : "";
  return upstream.length > 0 && params.responseModelId === upstream;
}

export function resolveNativeWebSearch(ctx: ProviderNativeWebSearchPolicyContext): boolean {
  const searchProvider = ctx.config?.tools?.web?.search?.provider?.trim().toLowerCase();
  const route = asOptionalRecord(ctx.modelParams?.[AUROROUTER_ROUTE_METADATA_KEY]);
  return (
    ctx.provider === "aurorouter" &&
    ctx.config?.tools?.web?.search?.enabled !== false &&
    (!searchProvider || searchProvider === "auto" || searchProvider === "openai") &&
    ctx.api === "openai-responses" &&
    route?.api === ctx.api &&
    route.baseUrl === ctx.baseUrl &&
    route.hostedWebSearch === true
  );
}

export function resolveAuroRouterServiceTiers(
  model: Pick<ProviderRuntimeModel, "api" | "baseUrl" | "params">,
): string[] | undefined {
  const route = asOptionalRecord(model.params?.[AUROROUTER_ROUTE_METADATA_KEY]);
  if (
    model.api !== "openai-responses" ||
    route?.api !== model.api ||
    route.baseUrl !== model.baseUrl
  ) {
    return undefined;
  }
  if (Array.isArray(route.permittedServiceTiers)) {
    return normalizeTrimmedStringList(route.permittedServiceTiers);
  }
  const tiers = normalizeTrimmedStringList(route.serviceTiers);
  return tiers.length > 0 ? tiers : undefined;
}

export function resolveServiceTiers(
  ctx: ProviderFastModePolicyContext,
): readonly string[] | undefined {
  if (ctx.provider !== "aurorouter" || ctx.runtimeId !== "aurotrone") {
    return undefined;
  }
  return resolveAuroRouterServiceTiers({
    api: ctx.api ?? "",
    baseUrl: ctx.baseUrl ?? "",
    params: ctx.modelParams,
  });
}

export function resolveFastModeSupport(ctx: ProviderFastModePolicyContext): boolean | undefined {
  if (ctx.runtimeId !== "aurotrone") {
    return undefined;
  }
  return resolveServiceTiers(ctx)?.includes("priority") ?? false;
}
