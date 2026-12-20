import type { StreamFn } from "aurotrone/plugin-sdk/agent-core";
import { defineSingleProviderPluginEntry } from "aurotrone/plugin-sdk/provider-entry";
import { transcribeOpenAiCompatibleAudio } from "aurotrone/plugin-sdk/provider-http";
import { createPayloadPatchStreamWrapper } from "aurotrone/plugin-sdk/provider-stream-shared";
import manifest from "./aurotrone.plugin.json" with { type: "json" };

const DEFAULT_GROQ_AUDIO_BASE_URL = "https://api.groq.com/openai/v1";
const DEFAULT_GROQ_AUDIO_MODEL = "whisper-large-v3-turbo";

function wrapGroqParsedReasoning(streamFn: StreamFn | undefined): StreamFn {
  return createPayloadPatchStreamWrapper(streamFn, ({ model, payload }) => {
    if (model.id.startsWith("qwen/") && model.reasoning && payload.reasoning_effort !== "none") {
      payload.reasoning_format = "parsed";
    }
  });
}

export default defineSingleProviderPluginEntry({
  id: "groq",
  name: "Groq Provider",
  description: "Bundled Groq provider plugin",
  manifest,
  provider: {
    label: "Groq",
    docsPath: "/providers/groq",
    catalog: { liveModelDiscovery: true, discoveryMode: "strict" },
    resolveRequestOutputTokens: (_model, _options, transportLimit) => transportLimit,
    wrapStreamFn: (ctx) => wrapGroqParsedReasoning(ctx.streamFn),
    wrapSimpleCompletionStreamFn: (ctx) => wrapGroqParsedReasoning(ctx.streamFn),
  },
  register(api) {
    api.registerMediaUnderstandingProvider({
      id: "groq",
      capabilities: ["audio"],
      defaultModels: { audio: DEFAULT_GROQ_AUDIO_MODEL },
      autoPriority: { audio: 20 },
      transcribeAudio: (req) =>
        transcribeOpenAiCompatibleAudio({
          ...req,
          defaultBaseUrl: DEFAULT_GROQ_AUDIO_BASE_URL,
          defaultModel: DEFAULT_GROQ_AUDIO_MODEL,
        }),
    });
  },
});
