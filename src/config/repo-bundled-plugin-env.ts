import os from "node:os";
import path from "node:path";

export function resolveRepoBundledPluginEnv(bundledPluginsDir: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    AUROTRONE_STATE_DIR: path.join(os.tmpdir(), "aurotrone-repo-bundled-plugin-state"),
    AUROTRONE_BUNDLED_PLUGINS_DIR: bundledPluginsDir,
  };
}
