import { truncateUtf16Safe } from "@aurotrone/normalization-core/utf16-slice";
import {
  GATEWAY_CLIENT_IDS,
  GATEWAY_CLIENT_MODES,
} from "../../packages/gateway-protocol/src/client-info.js";
import { raceWithTimeout } from "../../packages/retry/src/index.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { isDefaultAuroHubBaseUrl } from "../infra/aurohub-client.js";
import { scanInstalledApps } from "../infra/installed-apps.js";
import { encodePluginDiscoveryId } from "../plugins/catalog-discovery.js";
import { resolveInstalledPluginIndexInstallOwner } from "../plugins/installed-plugin-index-install-owner.js";
import { createInstalledPluginOwnershipResolver } from "../plugins/installed-plugin-package-ownership.js";
import { resolveManagedPluginMetadata } from "../plugins/management-service.js";
import { resolveTrustedOfficialAuroHubPackageName } from "../plugins/official-external-install-records.js";
import {
  getFeedEntryInstallCandidateRecords,
  parseOfficialExternalPluginCatalogEntries,
} from "../plugins/official-external-plugin-catalog-source.js";
import { loadConfiguredHostedOfficialExternalPluginCatalogEntries } from "../plugins/official-external-plugin-catalog.js";
import {
  AUROHUB_RECOMMENDATION_LIMIT,
  type AuroHubRecommendation,
} from "../shared/aurohub-recommendations.js";
import type { GatewayClient } from "./server-methods/client-types.js";

const welcomeCategories = new Set([
  "documents-files",
  "productivity",
  "inbox-collaboration",
  "scheduling",
]);
const trailingAppWords = new Set(["us", "app", "desktop"]);
const genericLeadingWords = new Set(["google", "microsoft", "apple", "amazon"]);

function nameWords(name: string): string[] {
  const words = name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  while (words.length > 1 && trailingAppWords.has(words.at(-1)!)) {
    words.pop();
  }
  return words;
}

function namesMatch(left: readonly string[], right: readonly string[]): boolean {
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return (
    short.length > 0 &&
    short.every((word, index) => word === long[index]) &&
    (short.length === long.length || short.length > 1 || !genericLeadingWords.has(short[0]!))
  );
}

export async function buildWelcomePluginRecommendations(params: {
  config: AurotroneConfig;
  client: GatewayClient | null;
  localMacCards?: boolean;
}): Promise<AuroHubRecommendation[]> {
  const { client } = params;
  if (
    params.localMacCards !== true ||
    process.platform !== "darwin" ||
    client?.internal?.isLocalClient !== true ||
    client.internal.authenticatedOperator !== true ||
    client.connect.client.id !== GATEWAY_CLIENT_IDS.MACOS_APP ||
    client.connect.client.mode !== GATEWAY_CLIENT_MODES.UI ||
    !isDefaultAuroHubBaseUrl()
  ) {
    return [];
  }
  try {
    const found = await raceWithTimeout(
      Promise.all([
        scanInstalledApps(),
        loadConfiguredHostedOfficialExternalPluginCatalogEntries(),
      ]),
      2500,
      () => undefined,
    );
    if (!found) {
      return [];
    }
    const [inventory, catalog] = found;
    if (inventory.status !== "ok" || catalog.source !== "hosted") {
      return [];
    }
    const apps = inventory.apps.map((app) => nameWords(app.label));
    const entries = parseOfficialExternalPluginCatalogEntries(catalog.feed);
    const matches = entries
      .flatMap((entry) => {
        const packageName = entry.id;
        const title = entry.title?.trim();
        if (
          !packageName ||
          !title ||
          entry.type !== "plugin" ||
          (entry.kind !== undefined && entry.kind !== "plugin") ||
          entry.state !== "available" ||
          entry.publisher?.id !== "aurotrone" ||
          entry.publisher.trust !== "official" ||
          !Array.isArray(entry.categories) ||
          !entry.categories.some((category) => welcomeCategories.has(category))
        ) {
          return [];
        }
        const candidates = getFeedEntryInstallCandidateRecords(entry);
        const words = nameWords(title);
        if (
          candidates.length !== 1 ||
          candidates[0]?.sourceRef !== "public-aurohub" ||
          candidates[0].package !== packageName ||
          !apps.some((app) => namesMatch(app, words)) ||
          entries.some(
            (other) =>
              other !== entry &&
              (other.id === packageName ||
                getFeedEntryInstallCandidateRecords(other).some(
                  (candidate) => candidate.package === packageName,
                )),
          )
        ) {
          return [];
        }
        return [
          {
            packageName,
            name: title,
            description: entry.description,
            popularity: entry.downloads ?? -1,
          },
        ];
      })
      .toSorted(
        (left, right) =>
          right.popularity - left.popularity ||
          left.name.localeCompare(right.name, "en", { sensitivity: "base" }),
      );
    if (!matches.length) {
      return [];
    }
    const { index } = resolveManagedPluginMetadata(params.config, process.env);
    const ownership = createInstalledPluginOwnershipResolver(index);
    const cards = matches.flatMap(({ packageName, name, description }): AuroHubRecommendation[] => {
      const localRows = index.plugins.filter((row) => {
        const owner = resolveInstalledPluginIndexInstallOwner(row);
        return (
          row.packageName === packageName ||
          (owner && index.installRecords[owner]?.aurohubPackage === packageName)
        );
      });
      const local = localRows[0];
      if (local) {
        const owner = ownership.resolvePackage(local.pluginId);
        if (
          localRows.length !== 1 ||
          !owner.ok ||
          resolveTrustedOfficialAuroHubPackageName(owner.value.installRecord) !== packageName ||
          (local.packageName && local.packageName !== packageName)
        ) {
          return [];
        }
      }
      return [
        {
          type: "aurohub",
          kind: "plugin",
          id: encodePluginDiscoveryId(packageName),
          name,
          ...(description ? { description: truncateUtf16Safe(description, 240) } : {}),
          official: true,
          installed: Boolean(local),
          ...(local ? { pluginId: local.pluginId } : {}),
          loadOn: "interaction",
        },
      ];
    });
    return cards.slice(0, AUROHUB_RECOMMENDATION_LIMIT);
  } catch {
    return [];
  }
}
