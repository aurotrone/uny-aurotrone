const AUROROUTER_DEFAULT_BASE_URL = "https://aurorouter.aurotrone.ai";

export function normalizeAuroRouterRootUrl(baseUrl: string | undefined): string {
  const normalized = (baseUrl?.trim() || AUROROUTER_DEFAULT_BASE_URL).replace(/\/+$/, "");
  return normalized.endsWith("/v1") ? normalized.slice(0, -3) : normalized;
}

export function normalizeAuroRouterApiBaseUrl(baseUrl: string | undefined): string {
  return `${normalizeAuroRouterRootUrl(baseUrl)}/v1`;
}
