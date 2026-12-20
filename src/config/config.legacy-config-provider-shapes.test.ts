import { describe, expect, it } from "vitest";
import { normalizeLegacyTalkConfig } from "../commands/doctor/shared/legacy-talk-config-normalizer.js";
import type { AurotroneConfig } from "./types.js";

describe("legacy provider-shaped config snapshots", () => {
  it("preserves provider-owned legacy Talk fields for the provider doctor migration", () => {
    const raw = {
      talk: {
        voiceAliases: {
          Aurod: "VoiceAlias1234567890",
          Roger: "CwhRBWXzGAHq8TQ4Fs17",
        },
      },
    };
    const changes: string[] = [];
    const migrated = normalizeLegacyTalkConfig(raw as unknown as AurotroneConfig, changes);

    expect(changes).toEqual([]);
    expect(migrated).toEqual(raw);
  });
});
