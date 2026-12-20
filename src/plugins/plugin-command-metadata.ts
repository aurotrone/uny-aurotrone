import {
  normalizeOptionalLowercaseString,
  normalizeOptionalString,
} from "@aurotrone/normalization-core/string-coerce";
import type { AurotronePluginCommandDefinition } from "./types.js";

export function pluginCommandSupportsChannel(
  command: Pick<AurotronePluginCommandDefinition, "channels">,
  channel?: string,
): boolean {
  if (!command.channels || command.channels.length === 0 || !channel) {
    return true;
  }
  const normalizedChannel = normalizeOptionalLowercaseString(channel);
  return command.channels.some(
    (entry) => normalizeOptionalLowercaseString(entry) === normalizedChannel,
  );
}

export function projectPluginCommandNativeMetadata(
  command: AurotronePluginCommandDefinition,
  provider?: string,
) {
  const normalizedProvider = normalizeOptionalLowercaseString(provider);
  const providerName = normalizedProvider ? command.nativeNames?.[normalizedProvider] : undefined;
  const defaultName = command.nativeNames?.default;
  const name =
    normalizeOptionalString(providerName) ??
    normalizeOptionalString(defaultName) ??
    (command.name.trim() || command.name);
  const providerProgress = normalizedProvider
    ? command.nativeProgressMessages?.[normalizedProvider]
    : undefined;
  const defaultProgress = command.nativeProgressMessages?.default;
  const progressMessage =
    normalizeOptionalString(providerProgress) ?? normalizeOptionalString(defaultProgress);
  const descriptionLocalizations = command.descriptionLocalizations
    ? Object.freeze({ ...command.descriptionLocalizations })
    : undefined;
  return {
    name,
    description: command.description.trim(),
    ...(descriptionLocalizations ? { descriptionLocalizations } : {}),
    acceptsArgs: command.acceptsArgs ?? false,
    requireAuth: command.requireAuth !== false,
    ...(progressMessage ? { progressMessage } : {}),
  } as const;
}
