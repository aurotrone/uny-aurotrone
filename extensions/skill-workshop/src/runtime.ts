import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { createPluginRuntimeStore, type PluginRuntime } from "aurotrone/plugin-sdk/runtime-store";

const store = createPluginRuntimeStore<PluginRuntime>({
  pluginId: "skill-workshop",
  errorMessage: "Skill Workshop runtime is not initialized.",
});

export const setWorkshopRuntime = store.setRuntime;
export const getWorkshopRuntime = store.getRuntime;

export function readWorkshopRuntimeConfig(): AurotroneConfig {
  // SAFETY: Workshop only reads this snapshot.
  return getWorkshopRuntime().config.current() as AurotroneConfig;
}

type WorkshopLogger = {
  debug: (message: string) => void;
  info: (message: string) => void;
  warn: (message: string) => void;
};

const noop = () => {};

export function workshopLog(): WorkshopLogger {
  const runtime = store.tryGetRuntime();
  if (!runtime) {
    return { debug: noop, info: noop, warn: noop };
  }
  const logger = runtime.logging.getChildLogger({ plugin: "skill-workshop" });
  return {
    debug: (message) => logger.debug?.(message),
    info: (message) => logger.info(message),
    warn: (message) => logger.warn(message),
  };
}
