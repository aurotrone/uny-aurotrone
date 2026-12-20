import {
  isProviderAuthProfileConfigured,
  isProviderAuthProfileConfiguredAsync,
} from "aurotrone/plugin-sdk/provider-auth";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/provider-auth";
import type {
  SpeechProviderPlugin,
  SpeechSynthesisRequest,
  SpeechSynthesisTarget,
} from "aurotrone/plugin-sdk/speech";
import { normalizeOptionalString } from "aurotrone/plugin-sdk/string-coerce-runtime";
import {
  createXaiSpeechProviderMetadata,
  readXaiSpeechOverrides,
  readXaiSpeechProviderConfig,
  resolveDirectXaiAudioApiKey,
  resolveXaiSpeechResponseFormat,
  xaiSpeechResponseFormatToFileExtension,
  XAI_TTS_FALLBACK_VOICES,
  normalizeXaiTtsBaseUrl,
  type XaiSpeechResponseFormat,
} from "./speech-provider-metadata-factory.js";
import { listXaiTtsVoices, xaiTTS, xaiTTSStream } from "./tts.js";

async function resolveXaiSpeechSynthesisRequest(
  req: Pick<
    SpeechSynthesisRequest,
    "cfg" | "providerConfig" | "providerOverrides" | "text" | "timeoutMs" | "signal"
  > & { target?: SpeechSynthesisTarget },
  forcedResponseFormat?: XaiSpeechResponseFormat,
) {
  const config = readXaiSpeechProviderConfig(req.providerConfig);
  const overrides = readXaiSpeechOverrides(req.providerOverrides);
  const { resolveGeneratedMediaMaxBytes } =
    await import("aurotrone/plugin-sdk/media-generation-runtime");
  return {
    text: req.text,
    apiKey: await resolveXaiAudioApiKey(config.apiKey, req.cfg),
    baseUrl: config.baseUrl,
    voiceId: overrides.voiceId ?? config.voiceId,
    language: overrides.language ?? config.language,
    speed: overrides.speed ?? config.speed,
    responseFormat:
      forcedResponseFormat ?? resolveXaiSpeechResponseFormat(req.target, config.responseFormat),
    timeoutMs: req.timeoutMs,
    signal: req.signal,
    maxBytes: resolveGeneratedMediaMaxBytes(req.cfg, "audio"),
  };
}

export function buildXaiSpeechProvider() {
  return {
    ...createXaiSpeechProviderMetadata({
      isProviderAuthProfileConfigured,
      isProviderAuthProfileConfiguredAsync,
    }),
    listVoices: async (req) => {
      const config = readXaiSpeechProviderConfig(req.providerConfig ?? {});
      const directApiKey = normalizeOptionalString(req.apiKey) ?? config.apiKey;
      const apiKey = await resolveOptionalXaiAudioApiKey(directApiKey, req.cfg);
      if (!apiKey) {
        return XAI_TTS_FALLBACK_VOICES.map((voice) => ({ id: voice, name: voice }));
      }
      return await listXaiTtsVoices({
        apiKey,
        baseUrl: normalizeXaiTtsBaseUrl(normalizeOptionalString(req.baseUrl) ?? config.baseUrl),
      });
    },
    synthesize: async (req) => {
      const params = await resolveXaiSpeechSynthesisRequest(req);
      return {
        audioBuffer: await xaiTTS(params),
        outputFormat: params.responseFormat,
        fileExtension: xaiSpeechResponseFormatToFileExtension(params.responseFormat),
        voiceCompatible: false,
      };
    },
    streamSynthesize: async (req) => {
      const params = await resolveXaiSpeechSynthesisRequest(req);
      const stream = await xaiTTSStream(params);
      return {
        audioStream: stream.audioStream,
        outputFormat: params.responseFormat,
        fileExtension: xaiSpeechResponseFormatToFileExtension(params.responseFormat),
        voiceCompatible: false,
        release: stream.release,
      };
    },
    synthesizeTelephony: async (req) => {
      const params = await resolveXaiSpeechSynthesisRequest(req, "pcm");
      return { audioBuffer: await xaiTTS(params), outputFormat: "pcm", sampleRate: 24000 };
    },
  } satisfies SpeechProviderPlugin;
}

async function resolveOptionalXaiAudioApiKey(
  configApiKey: string | undefined,
  cfg?: AurotroneConfig,
): Promise<string | undefined> {
  const direct = resolveDirectXaiAudioApiKey(configApiKey);
  if (direct) {
    return direct;
  }
  if (!cfg) {
    return undefined;
  }
  const { resolveApiKeyForProvider } = await import("aurotrone/plugin-sdk/provider-auth-runtime");
  const auth = await resolveApiKeyForProvider({ provider: "xai", cfg });
  return normalizeOptionalString(auth?.apiKey);
}

async function resolveXaiAudioApiKey(
  configApiKey: string | undefined,
  cfg: AurotroneConfig,
): Promise<string> {
  const apiKey = await resolveOptionalXaiAudioApiKey(configApiKey, cfg);
  if (apiKey) {
    return apiKey;
  }
  throw new Error(
    "xAI credentials missing for TTS. Sign in with `aurotrone onboard --auth-choice xai-oauth`, or run `aurotrone onboard --auth-choice xai-api-key`, or set XAI_API_KEY.",
  );
}
