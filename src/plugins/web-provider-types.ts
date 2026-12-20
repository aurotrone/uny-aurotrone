import type { TSchema } from "typebox";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { RuntimeEnv } from "../runtime.js";
import type {
  RuntimeWebFetchMetadata,
  RuntimeWebSearchMetadata,
} from "../secrets/runtime-web-tools.types.js";
import type { WizardPrompter } from "../wizard/prompts.js";
import type { SecretInputMode } from "./provider-auth-types.js";

export type WebSearchProviderToolDefinition = {
  description: string;
  parameters: TSchema;
  execute: (
    args: Record<string, unknown>,
    context?: WebSearchProviderToolExecutionContext,
  ) => Promise<Record<string, unknown>>;
};

export type WebFetchProviderToolDefinition = {
  description: string;
  parameters: TSchema;
  execute: (
    args: Record<string, unknown>,
    context?: {
      signal?: AbortSignal;
      sourceMaxChars?: number;
    },
  ) => Promise<Record<string, unknown>>;
};

type WebSearchProviderContext = {
  config?: AurotroneConfig;
  searchConfig?: Record<string, unknown>;
  runtimeMetadata?: RuntimeWebSearchMetadata;
  agentDir?: string;
};

export type WebSearchProviderToolExecutionContext = {
  signal?: AbortSignal;
  assertCurrent?: () => void;
  modelSelection?: { provider: string; model: string; authProfileId?: string };
};

type WebFetchProviderContext = {
  config?: AurotroneConfig;
  fetchConfig?: Record<string, unknown>;
  runtimeMetadata?: RuntimeWebFetchMetadata;
};

export type WebSearchCredentialResolutionSource = "config" | "secretRef" | "env" | "missing";

export type WebSearchProviderSetupContext = {
  config: AurotroneConfig;
  runtime: RuntimeEnv;
  prompter: WizardPrompter;
  quickstartDefaults?: boolean;
  secretInputMode?: SecretInputMode;
};

export type WebFetchCredentialResolutionSource = "config" | "secretRef" | "env" | "missing";

type WebProviderPluginBase = {
  id: string;
  label: string;
  hint: string;
  requiresCredential?: boolean;
  credentialLabel?: string;
  envVars: string[];
  placeholder: string;
  signupUrl: string;
  docsUrl?: string;
  autoDetectOrder?: number;
  credentialPath: string;
  inactiveSecretPaths?: string[];
  getCredentialValue: (config?: Record<string, unknown>) => unknown;
  setCredentialValue: (configTarget: Record<string, unknown>, value: unknown) => void;
  getConfiguredCredentialValue?: (config?: AurotroneConfig) => unknown;
  setConfiguredCredentialValue?: (configTarget: AurotroneConfig, value: unknown) => void;
  getConfiguredCredentialFallback?: (config?: AurotroneConfig) =>
    | {
        path: string;
        value: unknown;
      }
    | undefined;
  applySelectionConfig?: (config: AurotroneConfig) => AurotroneConfig;
};

export type WebSearchProviderPlugin = WebProviderPluginBase & {
  configPath?: readonly string[] | null;
  onboardingScopes?: readonly "text-inference"[];
  authProviderId?: string;
  credentialNote?: string;
  runSetup?: (ctx: WebSearchProviderSetupContext) => AurotroneConfig | Promise<AurotroneConfig>;
  resolveRuntimeMetadata?: (
    ctx: Omit<WebSearchProviderContext, "agentDir"> & {
      resolvedCredential?: {
        value?: string;
        source: WebSearchCredentialResolutionSource;
        fallbackEnvVar?: string;
      };
    },
  ) => Partial<RuntimeWebSearchMetadata> | Promise<Partial<RuntimeWebSearchMetadata>>;
  createTool: (ctx: WebSearchProviderContext) => WebSearchProviderToolDefinition | null;
};

export type PluginWebSearchProviderEntry = WebSearchProviderPlugin & {
  pluginId: string;
};

export type WebFetchProviderPlugin = WebProviderPluginBase & {
  resolveRuntimeMetadata?: (
    ctx: WebFetchProviderContext & {
      resolvedCredential?: {
        value?: string;
        source: WebFetchCredentialResolutionSource;
        fallbackEnvVar?: string;
      };
    },
  ) => Partial<RuntimeWebFetchMetadata> | Promise<Partial<RuntimeWebFetchMetadata>>;
  createTool: (ctx: WebFetchProviderContext) => WebFetchProviderToolDefinition | null;
};

export type PluginWebFetchProviderEntry = WebFetchProviderPlugin & {
  pluginId: string;
};
