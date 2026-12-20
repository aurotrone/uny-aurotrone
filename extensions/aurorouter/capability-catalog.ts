import type { PluginCapabilityCatalogEntry } from "aurotrone/plugin-sdk/plugin-entry";
import { buildAuroRouterSpeechProvider } from "./speech-provider.js";

export default ((context) => ({
  speechProviders: [buildAuroRouterSpeechProvider(context)],
})) satisfies PluginCapabilityCatalogEntry;
