import type { AurotroneConfig } from "../../../../src/config/types.aurotrone.js";

export function withFixturePlugin(
  config: AurotroneConfig,
  pluginDir: string,
  pluginId: string,
): AurotroneConfig {
  return {
    ...config,
    plugins: {
      ...config.plugins,
      enabled: true,
      allow: [...new Set([...(config.plugins?.allow ?? []), pluginId])],
      load: {
        ...config.plugins?.load,
        paths: [...new Set([...(config.plugins?.load?.paths ?? []), pluginDir])],
      },
      entries: {
        ...config.plugins?.entries,
        [pluginId]: { enabled: true },
      },
    },
  };
}
