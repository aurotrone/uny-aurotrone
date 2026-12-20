import type { AurotroneConfig } from "../../config/types.aurotrone.js";

export function isTerminalConfigEnabled(config: AurotroneConfig | undefined): boolean {
  return config?.gateway?.terminal?.enabled !== false;
}
