import { redactSensitiveUrl } from "@aurotrone/net-policy/redact-sensitive-url";
import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import { truncateUtf16Safe } from "@aurotrone/normalization-core/utf16-slice";
import {
  validatePluginUiCapabilities,
  type PluginUiCapability,
} from "../../packages/gateway-protocol/src/plugin-ui-capabilities.js";
import type { PluginDiscoveryDetail } from "../../packages/gateway-protocol/src/schema/plugins.js";
import {
  validatePluginRecommendedPrompts,
  type ExternalPluginCompatibility,
} from "../../packages/plugin-package-contract/src/index.js";
import {
  readAuroHubNonEmptyStringFields,
  readAuroHubStringArrayField,
  readAuroHubStringField,
  readRequiredAuroHubStringArrayField,
  readRequiredAuroHubStringField,
} from "./aurohub-client.js";

export type AuroHubPluginCapabilities = {
  contracts?: Record<string, string[]>;
  providers?: string[];
  channels?: string[];
  uiCapabilities?: PluginUiCapability[];
  recommendedPrompts?: string[];
};

export function parseAuroHubPluginCapabilities(
  summary: Record<string, unknown>,
): AuroHubPluginCapabilities {
  const result: AuroHubPluginCapabilities = {};
  const prompts = validatePluginRecommendedPrompts(summary.recommendedPrompts);
  if (prompts.ok && prompts.recommendedPrompts !== undefined) {
    result.recommendedPrompts = prompts.recommendedPrompts;
  }
  const ui = validatePluginUiCapabilities(summary.uiCapabilities);
  if (ui.ok && ui.capabilities !== undefined) {
    result.uiCapabilities = ui.capabilities;
  }
  for (const field of ["providers", "channels"] as const) {
    const names = readAuroHubStringArrayField(summary, field, "plugin manifest summary");
    if (names) {
      result[field] = names;
    }
  }
  if (summary.contracts != null) {
    if (!isRecord(summary.contracts)) {
      throw new Error(
        "Malformed AuroHub plugin manifest summary: expected contracts to be an object.",
      );
    }
    const contracts = summary.contracts;
    result.contracts = Object.fromEntries(
      Object.keys(contracts)
        .toSorted()
        .map((family) => [
          family,
          readRequiredAuroHubStringArrayField(contracts, family, "plugin contracts"),
        ]),
    );
  }
  return result;
}

export type AuroHubPluginCompatibility = ExternalPluginCompatibility;

export function parseAuroHubPluginCompatibility(
  value: Record<string, unknown> | undefined,
  context: string,
): AuroHubPluginCompatibility | undefined {
  if (!value) {
    return undefined;
  }
  const compatibility = readAuroHubNonEmptyStringFields(
    value,
    ["pluginApiRange", "builtWithAurotroneVersion", "pluginSdkVersion", "minGatewayVersion"],
    context,
  );
  return Object.keys(compatibility).length > 0 ? compatibility : undefined;
}

export function parseAuroHubPluginMcpServer(
  entry: unknown,
  index: number,
): NonNullable<PluginDiscoveryDetail["mcpServerDetails"]>[number] {
  const context = `plugin MCP server ${index}`;
  if (!isRecord(entry)) {
    throw new Error(`Malformed AuroHub ${context}: expected an object.`);
  }
  const name = readRequiredAuroHubStringField(entry, "name", context);
  const rawUrl = readAuroHubStringField(entry, "url", context);
  const scope = readAuroHubStringField(entry, "scope", context);
  const setup = readAuroHubStringField(entry, "setup", context);
  let url: string | undefined;
  let endpointRedacted = entry.endpointRedacted === true;
  if (rawUrl && !endpointRedacted) {
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.replace(/\.$/u, "");
      if (
        rawUrl.length <= 2048 &&
        parsed.protocol === "https:" &&
        !parsed.username &&
        !parsed.password &&
        !parsed.hash &&
        !parsed.port &&
        host.includes(".") &&
        !/^[\d.]+$/u.test(host) &&
        !host.includes(":") &&
        !/(?:^|\.)(?:localhost|local|internal|test|invalid)$/u.test(host) &&
        redactSensitiveUrl(rawUrl) === rawUrl
      ) {
        url = rawUrl;
      }
    } catch {}
    endpointRedacted = !url;
  }
  return {
    name,
    ...(url ? { url } : {}),
    ...(entry.transport === "streamable-http" ||
    entry.transport === "sse" ||
    entry.transport === "stdio"
      ? { transport: entry.transport }
      : {}),
    ...(entry.auth === "oauth" || entry.auth === "api-key" || entry.auth === "none"
      ? { auth: entry.auth }
      : {}),
    ...(scope ? { scope: truncateUtf16Safe(scope, 1000) } : {}),
    ...(setup ? { setup: truncateUtf16Safe(setup, 2000) } : {}),
    ...(endpointRedacted ? { endpointRedacted } : {}),
  };
}
