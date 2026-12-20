import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type {
  RealtimeTranscriptionProviderConfig,
  RealtimeTranscriptionSessionCallbacks,
} from "./provider-types.js";

export type RealtimeTranscriptionProviderResolveConfigContext = {
  cfg: AurotroneConfig;
  rawConfig: RealtimeTranscriptionProviderConfig;
  /** Explicit session selection. Takes precedence over saved provider aliases and defaults. */
  requestedModel?: string;
};

export type RealtimeTranscriptionProviderConfiguredContext = {
  cfg?: AurotroneConfig;
  providerConfig: RealtimeTranscriptionProviderConfig;
  selectedExplicitly?: boolean;
};

export type RealtimeTranscriptionSessionCreateRequest = RealtimeTranscriptionSessionCallbacks & {
  cfg?: AurotroneConfig;
  providerConfig: RealtimeTranscriptionProviderConfig;
};
