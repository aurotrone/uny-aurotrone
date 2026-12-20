import type { AurotroneConfig } from "../config/types.aurotrone.js";
import {
  mergePluginConfigUninstallActions,
  removePluginInstallOwnerFromConfig,
  removePluginRuntimePolicyFromConfig,
} from "./uninstall-package-config.js";
import type { PluginConfigUninstallActions } from "./uninstall-package-config.js";

export {
  isUninstallPathInsideOrEqual,
  resolveComparableUninstallPath,
  resolveUninstallChannelConfigKeys,
  type PluginConfigUninstallActions,
} from "./uninstall-package-config.js";

export function removePluginFromConfig(
  cfg: AurotroneConfig,
  pluginId: string,
  opts?: { channelIds?: string[] },
): { config: AurotroneConfig; actions: PluginConfigUninstallActions } {
  const hasInstallRecord = Object.hasOwn(cfg.plugins?.installs ?? {}, pluginId);
  const policy = removePluginRuntimePolicyFromConfig(cfg, pluginId, {
    ...(hasInstallRecord ? opts : { channelIds: [] }),
  });
  const owner = removePluginInstallOwnerFromConfig(policy.config, pluginId);
  return {
    config: owner.config,
    actions: mergePluginConfigUninstallActions(policy.actions, owner.actions),
  };
}
