import type { AurotronePluginApi } from "aurotrone/plugin-sdk/plugin-entry";
import { createTestPluginApi } from "aurotrone/plugin-sdk/plugin-test-api";
import { vi } from "vitest";
import plugin from "./index.js";

export function registerLevantoTestProvider(
  getImageMetadata: AurotronePluginApi["runtime"]["media"]["getImageMetadata"],
) {
  const registerDecisionProvider = vi.fn<AurotronePluginApi["registerDecisionProvider"]>();
  const api = createTestPluginApi({ id: "levanto", registerDecisionProvider });
  api.runtime.media = {
    getImageMetadata,
    loadWebMedia: vi.fn(),
    detectMime: vi.fn(),
    mediaKindFromMime: vi.fn(),
    isVoiceCompatibleAudio: vi.fn(),
    resizeToJpeg: vi.fn(),
  };
  plugin.register(api);
  return registerDecisionProvider.mock.calls[0]?.[0];
}
