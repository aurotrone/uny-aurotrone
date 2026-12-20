import { expectDefined } from "@aurotrone/normalization-core";
import { ensureAuthProfileStore } from "aurotrone/plugin-sdk/agent-runtime";
import type {
  AurotroneConfig,
  AurotronePluginApi,
  ProviderAuthResult,
  ProviderCatalogResult,
} from "aurotrone/plugin-sdk/plugin-entry";
import { createTestPluginApi } from "aurotrone/plugin-sdk/plugin-test-api";
import { expect, vi } from "vitest";
import plugin from "./index.js";

type RegisteredProvider = Parameters<AurotronePluginApi["registerProvider"]>[0];
type GithubCopilotTestProvider = RegisteredProvider & {
  auth: Array<{
    id: string;
    run: (ctx: unknown) => Promise<ProviderAuthResult | null>;
    runNonInteractive: (ctx: unknown) => Promise<AurotroneConfig | null>;
  }>;
  catalog: {
    run: (ctx: unknown) => Promise<ProviderCatalogResult>;
  };
  prepareDynamicModel: NonNullable<RegisteredProvider["prepareDynamicModel"]>;
  resolveDynamicModel: NonNullable<RegisteredProvider["resolveDynamicModel"]>;
  preferRuntimeResolvedModel: NonNullable<RegisteredProvider["preferRuntimeResolvedModel"]>;
  prepareRuntimeAuthV2: NonNullable<RegisteredProvider["prepareRuntimeAuthV2"]>;
  resolveThinkingProfile: NonNullable<RegisteredProvider["resolveThinkingProfile"]>;
};

export function requireAuthMethod<T>(methods: readonly T[], index: number): T {
  return expectDefined(methods[index], `GitHub Copilot auth method ${index}`);
}

export function registerProviderWithPluginConfig(pluginConfig: Record<string, unknown>) {
  const registerProviderMock = vi.fn<AurotronePluginApi["registerProvider"]>();
  plugin.register(
    createTestPluginApi({
      id: "github-copilot",
      pluginConfig,
      registerProvider: registerProviderMock,
    }),
  );
  expect(registerProviderMock).toHaveBeenCalledTimes(1);
  return expectDefined(
    registerProviderMock.mock.calls[0]?.[0],
    "provider registration",
  ) as GithubCopilotTestProvider;
}

export function interactiveContext(agentDir: string) {
  return {
    config: {},
    existingProfiles: Object.entries(ensureAuthProfileStore(agentDir).profiles).map(
      ([profileId, credential]) => ({ profileId, credential }),
    ),
    env: {},
    agentDir,
    workspaceDir: "/tmp/workspace",
    runtime: { log: vi.fn(), error: vi.fn(), exit: vi.fn() },
    opts: {},
    allowSecretRefPrompt: false,
    isRemote: false,
    oauth: { createVpsAwareHandlers: vi.fn() },
  };
}
