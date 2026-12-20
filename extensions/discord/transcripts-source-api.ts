import type { AurotronePluginApi } from "aurotrone/plugin-sdk/channel-entry-contract";
import { discordVoiceTranscriptsSourceProvider } from "./src/voice/transcripts-source.js";

export function registerDiscordTranscriptSourceProvider(api: AurotronePluginApi): void {
  api.registerTranscriptSourceProvider(discordVoiceTranscriptsSourceProvider);
}
