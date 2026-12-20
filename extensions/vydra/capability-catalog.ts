import type { PluginCapabilityCatalog } from "aurotrone/plugin-sdk/plugin-entry";
import { buildVydraSpeechProvider } from "./speech-provider.js";

export default {
  speechProviders: [buildVydraSpeechProvider()],
} satisfies PluginCapabilityCatalog;
