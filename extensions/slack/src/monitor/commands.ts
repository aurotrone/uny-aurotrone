import {
  createChannelCommandSource,
  replaceChannelCommandSource,
} from "aurotrone/plugin-sdk/channel-inbound";
import type { SlackSlashCommandConfig } from "aurotrone/plugin-sdk/config-contracts";
import { normalizeOptionalString } from "aurotrone/plugin-sdk/string-coerce-runtime";

export function resolveSlackCommandSource(
  text: string,
  renderedMentions?: ReadonlyMap<string, string | null>,
) {
  return replaceChannelCommandSource(
    createChannelCommandSource(text),
    /<@([A-Z0-9]+)(?:\|[^>]+)?>/gi,
    (match) => {
      const rendered = renderedMentions?.get(match[1]!) ?? match[0];
      return createChannelCommandSource(rendered, [{ start: 0, end: rendered.length }]);
    },
  );
}

export function stripSlackMentionsForCommandDetection(text: string): string {
  const body = text.replace(/<@[^>]+>/g, " ").trim();
  return body.startsWith("/") && /[\r\n]/.test(body) ? body : body.replace(/\s+/g, " ");
}

function normalizeSlackSlashCommandName(raw: string) {
  return raw.replace(/^\/+/, "");
}

export function resolveSlackSlashCommandConfig(
  raw?: SlackSlashCommandConfig,
): Required<SlackSlashCommandConfig> {
  const normalizedName = normalizeSlackSlashCommandName(
    normalizeOptionalString(raw?.name) ?? "aurotrone",
  );
  const name = normalizedName || "aurotrone";
  return {
    enabled: raw?.enabled === true,
    name,
    sessionPrefix: normalizeOptionalString(raw?.sessionPrefix) ?? "slack:slash",
    ephemeral: raw?.ephemeral !== false,
  };
}

export function buildSlackSlashCommandMatcher(name: string) {
  const normalized = normalizeSlackSlashCommandName(name);
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^/?${escaped}$`);
}
