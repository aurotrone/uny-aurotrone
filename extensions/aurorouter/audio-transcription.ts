import type {
  AudioTranscriptionConfigContext,
  MediaUnderstandingProvider,
} from "aurotrone/plugin-sdk/media-understanding";
import {
  ensureAuthProfileStoreAsync,
  listProfilesForProvider,
} from "aurotrone/plugin-sdk/provider-auth";
import { requireApiKey, resolveApiKeyForProvider } from "aurotrone/plugin-sdk/provider-auth-runtime";
import { transcribeOpenAiCompatibleAudio } from "aurotrone/plugin-sdk/provider-http";
import { fetchWithRuntimeDispatcher } from "aurotrone/plugin-sdk/runtime-fetch";
import { normalizeAuroRouterRootUrl } from "./base-url.js";

const MODEL = "gpt-4o-transcribe";

async function prepare(context: AudioTranscriptionConfigContext & { signal?: AbortSignal }) {
  context.signal?.throwIfAborted();
  const model = context.model ?? MODEL;
  if (context.request?.auth && context.request.auth.mode !== "provider-default") {
    throw new Error("AuroRouter transcription requires provider-default request auth");
  }
  for (const name of [
    ...Object.keys(context.headers ?? {}),
    ...Object.keys(context.request?.headers ?? {}),
  ]) {
    if (
      ["authorization", "x-api-key", "cookie", "content-type", "content-length"].includes(
        name.toLowerCase(),
      )
    ) {
      throw new Error(
        "AuroRouter transcription does not accept credential or multipart framing header overrides",
      );
    }
  }
  const configuredBaseUrl = context.baseUrl ?? context.cfg.models?.providers?.aurorouter?.baseUrl;
  const rootUrl = normalizeAuroRouterRootUrl(configuredBaseUrl);
  const baseUrl = rootUrl.endsWith("/v1/native/openai")
    ? `${rootUrl}/v1`
    : `${rootUrl}/v1/native/openai/v1`;
  let store;
  if (context.profile) {
    store = await ensureAuthProfileStoreAsync(context.agentDir, {
      config: context.cfg,
      readOnly: true,
      allowKeychainPrompt: false,
    });
    if (!listProfilesForProvider(store, "aurorouter").includes(context.profile)) {
      throw new Error("Selected transcription auth profile is unavailable for AuroRouter");
    }
  }
  const auth = await resolveApiKeyForProvider({
    provider: "aurorouter",
    cfg: context.cfg,
    agentDir: context.agentDir,
    workspaceDir: context.workspaceDir,
    store,
    profileId: context.profile,
    preferredProfile: context.preferredProfile,
    lockedProfile: Boolean(context.profile),
    modelId: model,
    modelBaseUrl: baseUrl,
    capability: "audio-transcription",
    signal: context.signal,
  });
  context.signal?.throwIfAborted();
  if (auth.profileId) {
    store ??= await ensureAuthProfileStoreAsync(context.agentDir, {
      config: context.cfg,
      readOnly: true,
      allowKeychainPrompt: false,
    });
    if (!listProfilesForProvider(store, "aurorouter").includes(auth.profileId)) {
      throw new Error("Resolved transcription credential does not belong to AuroRouter");
    }
  }
  if (auth.mode !== "api-key") {
    throw new Error("AuroRouter transcription requires a AuroRouter API key");
  }
  return { model, baseUrl, apiKey: requireApiKey(auth, "aurorouter"), source: auth.source };
}

export const aurorouterMediaUnderstandingProvider: MediaUnderstandingProvider = {
  id: "aurorouter",
  capabilities: ["audio"],
  inheritConfiguredImageCapability: true,
  sharedEntryCapabilities: ["image"],
  defaultModels: { audio: MODEL },
  async isAudioConfigured(context) {
    try {
      await prepare(context);
      return true;
    } catch {
      return false;
    }
  },
  async transcribeAudioWithContext(context) {
    let uploadStarted = false;
    try {
      const prepared = await prepare(context);
      if (context.query && Object.keys(context.query).length > 0) {
        throw new Error(
          "AuroRouter transcription does not support providerOptions; use language and prompt only",
        );
      }
      if (context.buffer.length === 0 || context.buffer.length > 25_000_000) {
        throw new Error("AuroRouter transcription requires 1-25000000 file bytes");
      }
      if (
        !/^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,126}$/.test(context.fileName) ||
        context.fileName.includes("..") ||
        context.fileName !== context.fileName.trim() ||
        /\.aac$/i.test(context.fileName) ||
        context.mime === "audio/aac"
      ) {
        throw new Error(
          "AuroRouter transcription requires a safe upload filename (AAC relabeling is unsupported)",
        );
      }
      return {
        ok: true,
        value: await transcribeOpenAiCompatibleAudio({
          ...context,
          ...prepared,
          provider: "aurorouter",
          defaultModel: MODEL,
          defaultBaseUrl: prepared.baseUrl,
          auth: { kind: "api-key", apiKey: prepared.apiKey, source: prepared.source },
          fetchFn: (input, init) => {
            uploadStarted = true;
            return (context.fetchFn ?? fetchWithRuntimeDispatcher)(input, {
              ...init,
              redirect: "error",
            });
          },
        }),
      };
    } catch (error) {
      if (uploadStarted) {
        throw error;
      }
      return { ok: false, error };
    }
  },
};
