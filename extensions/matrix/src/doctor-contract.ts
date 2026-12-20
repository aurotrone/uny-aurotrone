import type {
  ChannelDoctorConfigMutation,
  ChannelDoctorLegacyConfigRule,
} from "aurotrone/plugin-sdk/channel-contract";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import {
  defineChannelAliasMigration,
  stripRetiredChannelKeys,
} from "aurotrone/plugin-sdk/runtime-doctor-migrations";
import { isRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import type { MatrixStreamingMode } from "./types.js";

function parseMatrixStreamingMode(value: unknown): MatrixStreamingMode | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === "partial" ||
    normalized === "quiet" ||
    normalized === "progress" ||
    normalized === "off"
    ? normalized
    : null;
}

const streamingAliasMigration = defineChannelAliasMigration<MatrixStreamingMode>({
  channelId: "matrix",
  streaming: {
    defaultMode: "off",
    resolveMode: (entry) => {
      const streaming = isRecord(entry.streaming) ? entry.streaming : null;
      const parsed = parseMatrixStreamingMode(streaming ? streaming.mode : entry.streaming);
      if (parsed) {
        return parsed;
      }
      return entry.streaming === true ? "partial" : "off";
    },
  },
  accountStreamingReplacesRoot: true,
});

export const legacyConfigRules: ChannelDoctorLegacyConfigRule[] =
  streamingAliasMigration.legacyConfigRules;

export function normalizeCompatibilityConfig({
  cfg,
}: {
  cfg: AurotroneConfig;
}): ChannelDoctorConfigMutation {
  const changes: string[] = [];
  const withoutJunkStreamMode = stripRetiredChannelKeys({
    cfg,
    channelId: "matrix",
    keys: new Set(["streamMode"]),
    scope: "root-and-accounts",
    onRemove: ({ key, pathPrefix }) =>
      changes.push(`Removed ${pathPrefix}.${key} (never read by the Matrix runtime).`),
  }).config;
  return streamingAliasMigration.normalizeChannelConfig({
    cfg: withoutJunkStreamMode,
    changes,
  });
}
