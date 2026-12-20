import { expect, it } from "vitest";
import { setRuntimeConfigSnapshot } from "../../config/runtime-snapshot.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { withServer } from "../../plugin-sdk/test-helpers/http-test-server.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";
import { runTtsVoices } from "./tts-runtime.js";

it("lists voices with a saved API key while preserving an explicit TTS key", async () =>
  withAurotroneTestState(
    {
      env: {
        ELEVENLABS_API_KEY: undefined,
        XI_API_KEY: undefined,
        AUROTRONE_DISABLE_BUNDLED_PLUGINS: undefined,
      },
    },
    async (state) => {
      await state.writeAuthProfiles({
        version: 1,
        profiles: {
          "elevenlabs:manual": {
            type: "api_key",
            provider: "elevenlabs",
            key: "synthetic-profile-key",
          },
        },
      });
      let expectedKey = "synthetic-profile-key";
      await withServer(
        (request, response) => {
          const authorized = request.headers["xi-api-key"] === expectedKey;
          response.writeHead(authorized ? 200 : 401, { "content-type": "application/json" });
          response.end(
            JSON.stringify({
              voices: authorized ? [{ voice_id: "saved-voice", name: "Saved voice" }] : [],
              has_more: false,
            }),
          );
        },
        async (baseUrl) => {
          const cfg: AurotroneConfig = {
            tts: { provider: "elevenlabs", providers: { elevenlabs: { baseUrl } } },
          };
          await state.writeConfig(cfg);
          setRuntimeConfigSnapshot(cfg, cfg);
          await expect(runTtsVoices("elevenlabs")).resolves.toEqual([
            { id: "saved-voice", name: "Saved voice" },
          ]);

          expectedKey = "synthetic-config-key";
          const explicit: AurotroneConfig = {
            tts: {
              provider: "elevenlabs",
              providers: { elevenlabs: { baseUrl, apiKey: expectedKey } },
            },
          };
          setRuntimeConfigSnapshot(explicit, explicit);
          await expect(runTtsVoices()).resolves.toEqual([
            { id: "saved-voice", name: "Saved voice" },
          ]);
        },
      );
    },
  ));
