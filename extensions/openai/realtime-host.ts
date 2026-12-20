import { resolveAgentDir } from "aurotrone/plugin-sdk/agent-scope-runtime";
import { formatErrorMessage } from "aurotrone/plugin-sdk/error-runtime";
import type { PluginCapabilityCatalogHostContext } from "aurotrone/plugin-sdk/plugin-entry";
import {
  isProviderAuthProfileConfigured,
  isProviderAuthProfileConfiguredAsync,
  resolveProviderAuthProfileApiKey,
} from "aurotrone/plugin-sdk/provider-auth";
import {
  createProviderHttpError,
  readProviderJsonResponse,
  readProviderTextResponse,
  resolveProviderRequestHeaders,
} from "aurotrone/plugin-sdk/provider-http";
import {
  captureWsEventAsync,
  createDebugProxyWebSocketAgent,
  resolveDebugProxySettings,
} from "aurotrone/plugin-sdk/proxy-capture";
import { createRealtimeTranscriptionWebSocketSession } from "aurotrone/plugin-sdk/realtime-transcription-session";
import { warn } from "aurotrone/plugin-sdk/runtime-env";
import { redactSensitiveText } from "aurotrone/plugin-sdk/security-runtime";
import { fetchWithSsrFGuard } from "aurotrone/plugin-sdk/ssrf-runtime";

export const openAIRealtimeHost = {
  resolveAgentDir,
  isProviderAuthProfileConfigured,
  isProviderAuthProfileConfiguredAsync,
  resolveProviderAuthProfileApiKey,
  resolveProviderRequestHeaders,
  createRealtimeTranscriptionWebSocketSession,
  captureWsEventAsync,
  createDebugProxyWebSocketAgent,
  resolveDebugProxySettings,
  fetchWithSsrFGuard,
  createProviderHttpError,
  readProviderJsonResponse,
  readProviderTextResponse,
  formatErrorMessage,
  warn,
  redactSensitiveText,
} satisfies Omit<
  PluginCapabilityCatalogHostContext,
  | "isProviderApiKeyConfigured"
  | "isProviderApiKeyConfiguredAsync"
  | "resolveApiKeyForProvider"
  | "captureWsEvent"
>;

export type OpenAIRealtimeHost = typeof openAIRealtimeHost;
