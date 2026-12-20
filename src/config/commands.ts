import { normalizeOptionalLowercaseString } from "@aurotrone/normalization-core/string-coerce";
import { getLoadedChannelPlugin, normalizeChannelId } from "../channels/plugins/index.js";
import { resolveReadOnlyChannelCommandDefaults } from "../channels/plugins/read-only-command-defaults.js";
import type { ChannelId } from "../channels/plugins/types.public.js";
import type { NativeCommandsSetting } from "./types.js";
import type { AurotroneConfig } from "./types.aurotrone.js";

type NativeCommandSettingParams = {
  providerId: ChannelId;
  providerSetting?: NativeCommandsSetting;
  globalSetting?: NativeCommandsSetting;
  env?: NodeJS.ProcessEnv;
  stateDir?: string;
  workspaceDir?: string;
  config?: AurotroneConfig;
  autoDefault?: boolean;
};

export function resolveNativeSkillsEnabled(params: NativeCommandSettingParams): boolean {
  return resolveNativeCommandSetting(params, "nativeSkills");
}

export function resolveNativeCommandsEnabled(params: NativeCommandSettingParams): boolean {
  return resolveNativeCommandSetting(params, "native");
}

function resolveNativeCommandSetting(
  params: NativeCommandSettingParams,
  kind: "native" | "nativeSkills",
): boolean {
  const { providerId, providerSetting, globalSetting, ...options } = params;
  const setting = providerSetting === undefined ? globalSetting : providerSetting;
  if (typeof setting === "boolean") {
    return setting;
  }
  const id = normalizeChannelId(providerId) ?? normalizeOptionalLowercaseString(providerId);
  if (!id) {
    return false;
  }
  if (typeof options.autoDefault === "boolean") {
    return options.autoDefault;
  }
  const commandDefaults =
    getLoadedChannelPlugin(id)?.commands ??
    (options.config
      ? resolveReadOnlyChannelCommandDefaults(id, {
          ...options,
          config: options.config,
        })
      : undefined);
  return kind === "native"
    ? commandDefaults?.nativeCommandsAutoEnabled === true
    : commandDefaults?.nativeSkillsAutoEnabled === true;
}

export function isNativeCommandsExplicitlyDisabled(params: {
  providerSetting?: NativeCommandsSetting;
  globalSetting?: NativeCommandsSetting;
}): boolean {
  const { providerSetting, globalSetting } = params;
  return providerSetting === false || (providerSetting === undefined && globalSetting === false);
}
