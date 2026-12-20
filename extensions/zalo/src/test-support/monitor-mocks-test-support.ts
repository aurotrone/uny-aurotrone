import fs from "node:fs/promises";
import path from "node:path";
import { createChannelIngressQueueForTests } from "aurotrone/plugin-sdk/channel-ingress-test-runtime";
import { createPluginRuntimeMock } from "aurotrone/plugin-sdk/channel-test-helpers";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import type { PluginRuntime } from "aurotrone/plugin-sdk/core";
import { createLazyRuntimeModule } from "aurotrone/plugin-sdk/lazy-runtime";
import {
  createEmptyPluginRegistry,
  createRuntimeEnv,
  setActivePluginRegistry,
} from "aurotrone/plugin-sdk/plugin-test-runtime";
import {
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
} from "aurotrone/plugin-sdk/sqlite-runtime-testing";
import { resolvePreferredAurotroneTmpDir } from "aurotrone/plugin-sdk/temp-path";
import { vi } from "vitest";
import type { ResolvedZaloAccount } from "../types.js";

type MonitorModule = typeof import("../monitor.js");

const monitorModuleUrl = new URL("../monitor.ts", import.meta.url).href;
const webhookModuleUrl = new URL("../monitor.webhook.ts", import.meta.url).href;
const apiModuleId = new URL("../api.js", import.meta.url).pathname;
const runtimeModuleId = new URL("../runtime.js", import.meta.url).pathname;

type UnknownCall = (...args: unknown[]) => unknown;
type AsyncUnknownCall = (...args: unknown[]) => Promise<unknown>;
const cachedMonitorModules = new Map<string, Promise<MonitorModule>>();
let lifecycleStateDir: string | undefined;
let previousLifecycleStateDir: string | undefined;
let waitForLifecycleIngressIdle: (() => Promise<void>) | undefined;

const apiMocks = vi.hoisted(() => ({
  setWebhook: vi.fn<AsyncUnknownCall>(async () => ({ ok: true, result: { url: "" } })),
  deleteWebhook: vi.fn<AsyncUnknownCall>(async () => ({ ok: true, result: { url: "" } })),
  getWebhookInfo: vi.fn<AsyncUnknownCall>(async () => ({ ok: true, result: { url: "" } })),
  getUpdates: vi.fn<UnknownCall>(() => new Promise(() => {})),
  sendChatAction: vi.fn<AsyncUnknownCall>(async () => ({ ok: true })),
  sendMessage: vi.fn<AsyncUnknownCall>(async () => ({
    ok: true,
    result: { message_id: "zalo-test-reply-1" },
  })),
  sendPhoto: vi.fn<AsyncUnknownCall>(async () => ({ ok: true })),
}));

const getZaloRuntimeMock = vi.hoisted(() => vi.fn<UnknownCall>());
export { getZaloRuntimeMock };
export const {
  getUpdates: getUpdatesMock,
  sendMessage: sendMessageMock,
  sendPhoto: sendPhotoMock,
} = apiMocks;

function installLifecycleModuleMocks() {
  vi.doMock("aurotrone/plugin-sdk/channel-outbound", async () => {
    const actual = await vi.importActual<typeof import("aurotrone/plugin-sdk/channel-outbound")>(
      "aurotrone/plugin-sdk/channel-outbound",
    );
    return {
      ...actual,
      createChannelIngressMonitor: (
        ...args: Parameters<typeof actual.createChannelIngressMonitor>
      ) => {
        const monitor = actual.createChannelIngressMonitor(...args);
        waitForLifecycleIngressIdle = monitor.waitForIdle;
        return monitor;
      },
    };
  });
  vi.doMock(apiModuleId, async () => {
    return { ...(await vi.importActual<object>(apiModuleId)), ...apiMocks };
  });

  vi.doMock(runtimeModuleId, () => ({
    getZaloRuntime: getZaloRuntimeMock,
  }));
}

const importCachedWebhookModule = createLazyRuntimeModule(
  () => import(webhookModuleUrl) as Promise<typeof import("../monitor.webhook.js")>,
);

export async function resetLifecycleTestState() {
  waitForLifecycleIngressIdle = undefined;
  await closeAurotroneAgentDatabasesAsync();
  closeAurotroneAgentDatabasesForTest();
  await closeAurotroneStateDatabaseAsync();
  closeAurotroneStateDatabaseForTest();
  if (lifecycleStateDir) {
    await fs.rm(lifecycleStateDir, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 25,
    });
    lifecycleStateDir = undefined;
  }
  if (previousLifecycleStateDir === undefined) {
    delete process.env.AUROTRONE_STATE_DIR;
  } else {
    process.env.AUROTRONE_STATE_DIR = previousLifecycleStateDir;
    previousLifecycleStateDir = undefined;
  }
  vi.clearAllMocks();
  (await importCachedWebhookModule()).zaloWebhookRuntime.clearZaloWebhookSecurityStateForTest();
  setActivePluginRegistry(createEmptyPluginRegistry());
}

export function setLifecycleRuntimeCore(
  channel: NonNullable<NonNullable<Parameters<typeof createPluginRuntimeMock>[0]>["channel"]>,
  state?: NonNullable<Parameters<typeof createPluginRuntimeMock>[0]>["state"],
) {
  getZaloRuntimeMock.mockReturnValue(createPluginRuntimeMock({ channel, state }));
}

export async function loadCachedLifecycleMonitorModule(key: string): Promise<MonitorModule> {
  if (!cachedMonitorModules.has(key)) {
    installLifecycleModuleMocks();
    cachedMonitorModules.set(key, import(`${monitorModuleUrl}?t=${key}`) as Promise<MonitorModule>);
  }
  return await cachedMonitorModules.get(key)!;
}

export async function prepareLifecycleIngress() {
  const core = getZaloRuntimeMock() as PluginRuntime;
  if (!lifecycleStateDir) {
    previousLifecycleStateDir = process.env.AUROTRONE_STATE_DIR;
    lifecycleStateDir = await fs.realpath(
      await fs.mkdtemp(path.join(resolvePreferredAurotroneTmpDir(), "aurotrone-zalo-lifecycle-")),
    );
    process.env.AUROTRONE_STATE_DIR = lifecycleStateDir;
  }
  const stateDir = lifecycleStateDir;
  core.state.openChannelIngressQueue = (<T>(options: { accountId?: string }) =>
    createChannelIngressQueueForTests<T>({
      channelId: "zalo",
      accountId: options.accountId ?? "default",
      stateDir,
    })) as PluginRuntime["state"]["openChannelIngressQueue"];
}

export async function waitForLifecycleIngress() {
  if (!waitForLifecycleIngressIdle) {
    throw new Error("missing Zalo ingress monitor");
  }
  await waitForLifecycleIngressIdle();
}

export async function startWebhookLifecycleMonitor(params: {
  account: ResolvedZaloAccount;
  config: AurotroneConfig;
  cacheKey: string;
}) {
  const { account, config, cacheKey } = params;
  await prepareLifecycleIngress();
  const registry = createEmptyPluginRegistry();
  setActivePluginRegistry(registry);
  const abort = new AbortController();
  const runtime = createRuntimeEnv();
  const { normalizeSecretInputString } = await import("aurotrone/plugin-sdk/secret-input");
  const { monitorZaloProvider } = await loadCachedLifecycleMonitorModule(cacheKey);
  const run = monitorZaloProvider({
    token: "zalo-token",
    account,
    config,
    runtime,
    abortSignal: abort.signal,
    useWebhook: true,
    webhookUrl: account.config.webhookUrl,
    webhookSecret: normalizeSecretInputString(account.config.webhookSecret),
  });

  const route = await vi.waitFor(() => {
    const webhookRoute = registry.httpRoutes.find((entry) => entry.source === "zalo-webhook");
    const hostedMediaRoute = registry.httpRoutes.find(
      (entry) => entry.source === "zalo-hosted-media",
    );
    if (apiMocks.setWebhook.mock.calls.length !== 1 || !webhookRoute || !hostedMediaRoute) {
      throw new Error("waiting for webhook registration");
    }
    return webhookRoute;
  });

  return {
    route,
    runtime,
    waitForIdle: waitForLifecycleIngress,
    stop: async () => {
      abort.abort();
      await run;
    },
  };
}
