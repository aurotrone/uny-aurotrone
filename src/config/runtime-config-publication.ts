import type { AurotroneConfig } from "./types.aurotrone.js";

export const runtimeConfigPublication: {
  current?: { config: AurotroneConfig; revision: object };
} = {};
