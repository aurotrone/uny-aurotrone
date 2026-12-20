import type { AurotroneConfig } from "../config/types.aurotrone.js";

const DEFAULT_REMOTE_MODEL_CATALOG_URL = "https://catalog.aurotrone.ai/models/v3/catalog.json";
const RETIRED_DEFAULT_REMOTE_MODEL_CATALOG_URLS: ReadonlySet<string> = new Set([
  "https://catalog.aurotrone.ai/models/v1/catalog.json",
  "https://catalog.aurotrone.ai/models/v2/catalog.json",
]);

export function isRemoteModelCatalogRefreshEnabled(config: AurotroneConfig): boolean {
  return config.models?.catalogRefresh?.enabled !== false;
}

export function resolveRemoteCatalogUrl(config: AurotroneConfig): string {
  return config.models?.catalogRefresh?.url?.trim() || DEFAULT_REMOTE_MODEL_CATALOG_URL;
}

export function isRemoteCatalogSourceActive(config: AurotroneConfig, sourceUrl: string): boolean {
  const url = resolveRemoteCatalogUrl(config);
  return (
    sourceUrl === url ||
    (url === DEFAULT_REMOTE_MODEL_CATALOG_URL &&
      RETIRED_DEFAULT_REMOTE_MODEL_CATALOG_URLS.has(sourceUrl))
  );
}
