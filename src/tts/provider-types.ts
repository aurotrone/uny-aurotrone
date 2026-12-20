import type { TalkProviderConfig } from "../config/types.gateway.js";
import type { AurotroneConfig } from "../config/types.js";
import type { ResolvedTtsPersona, TtsModelOverrideConfig } from "../config/types.tts.js";
import type {
  SpeechProviderConfig,
  SpeechProviderId,
  SpeechProviderOverrides,
  SpeechSynthesisTarget,
} from "./tts-runtime-types.js";

export type SpeechModelOverridePolicy = {
  [Key in keyof TtsModelOverrideConfig]-?: Exclude<TtsModelOverrideConfig[Key], undefined>;
};

export type SpeechProviderConfiguredContext = {
  cfg?: AurotroneConfig;
  providerConfig: SpeechProviderConfig;
  timeoutMs: number;
};

export type SpeechSynthesisRequest = {
  text: string;
  cfg: AurotroneConfig;
  providerConfig: SpeechProviderConfig;
  target: SpeechSynthesisTarget;
  providerOverrides?: SpeechProviderOverrides;
  timeoutMs: number;
  signal?: AbortSignal;
};

export type SpeechSynthesisStreamRequest = SpeechSynthesisRequest;

export type SpeechTelephonySynthesisRequest = Omit<SpeechSynthesisRequest, "target">;

export type SpeechProviderPrepareSynthesisContext = SpeechSynthesisRequest & {
  isTalk?: boolean;
  persona?: ResolvedTtsPersona;
  personaProviderConfig?: SpeechProviderConfig;
};

export type SpeechListVoicesRequest = {
  cfg?: AurotroneConfig;
  providerConfig?: SpeechProviderConfig;
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
};

export type SpeechProviderResolveConfigContext = {
  cfg: AurotroneConfig;
  rawConfig: Record<string, unknown>;
  timeoutMs: number;
};

export type SpeechDirectiveTokenParseContext = {
  key: string;
  value: string;
  policy: SpeechModelOverridePolicy;
  selectedProvider?: SpeechProviderId;
  providerConfig?: SpeechProviderConfig;
  currentOverrides?: SpeechProviderOverrides;
};

export type SpeechProviderResolveTalkConfigContext = {
  cfg: AurotroneConfig;
  baseTtsConfig: Record<string, unknown>;
  talkProviderConfig: TalkProviderConfig;
  timeoutMs: number;
};

export type SpeechProviderResolveTalkOverridesContext = {
  talkProviderConfig: TalkProviderConfig;
  params: Record<string, unknown>;
};
