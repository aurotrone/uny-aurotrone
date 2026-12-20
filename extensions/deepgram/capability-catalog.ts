import type { PluginCapabilityCatalogHostEntry } from "aurotrone/plugin-sdk/plugin-entry";
import { buildDeepgramRealtimeTranscriptionProvider } from "./realtime-transcription-provider-factory.js";

export default ((context) => ({
  realtimeTranscriptionProviders: [buildDeepgramRealtimeTranscriptionProvider(context)],
})) satisfies PluginCapabilityCatalogHostEntry;
