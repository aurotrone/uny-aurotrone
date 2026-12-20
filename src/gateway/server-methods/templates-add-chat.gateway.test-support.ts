import { expect, vi } from "vitest";
import type { ModelChoice } from "../../../packages/gateway-protocol/src/schema/model-catalog.js";
import {
  registerRuntimeConfigWriteListener,
  setRuntimeConfigSnapshot,
} from "../../config/runtime-snapshot.js";
import { getRuntimeConfigWriteApplication } from "../../config/runtime-write-application.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import {
  withAurotroneTestState,
  type AurotroneTestState,
} from "../../test-utils/aurotrone-test-state.js";
import type { DedupeEntry } from "../server-shared.js";
import { createDeletionCron } from "./agents-delete.fixture.test-support.js";
import { templatesAddHandlers } from "./templates-add.js";
import type { GatewayRequestHandlerOptions, RespondFn } from "./types.js";

export async function withGateway(
  run: (gateway: {
    state: AurotroneTestState;
    config: () => AurotroneConfig;
    root: string;
    cron: ReturnType<typeof createDeletionCron>["cron"];
    cronAddCount: () => number;
    events: Array<{ stage: string; agentId: string }>;
    add: (params: Record<string, unknown>, timeZone?: string) => Promise<Parameters<RespondFn>>;
    status: (requestId: string, agentId: string, recoveryScope?: string) => Promise<unknown>;
    workspace: (agentId: string) => string;
  }) => Promise<void>,
  entries: NonNullable<AurotroneConfig["agents"]>["entries"] = {},
  tools?: AurotroneConfig["tools"],
  hostModels: ModelChoice[] | Error = [],
) {
  await withAurotroneTestState(
    {
      label: "template-chat-add",
      env: {
        AUROTRONE_DISABLE_BUNDLED_PLUGINS: "1",
        AUROTRONE_DISABLE_BUNDLED_SOURCE_OVERLAYS: "1",
        AUROTRONE_AUROHUB_URL: undefined,
        AUROHUB_URL: undefined,
      },
    },
    async (state) => {
      let config: AurotroneConfig = {
        ...(tools ? { tools } : {}),
        gateway: { controlUi: { experimental: { templates: true } } },
        agents: {
          entries: { main: { workspace: state.path("existing-workspace") }, ...entries },
          ...(Object.keys(entries).length > 0 ? { ownership: "explicit" as const } : {}),
          defaults: { model: "ollama/test-model" },
        },
        plugins: { entries: { "expedia-aurotrone": { enabled: false } } },
      };
      await state.writeConfig(config);
      setRuntimeConfigSnapshot(config);
      const unsubscribe = registerRuntimeConfigWriteListener((event) => {
        config = event.sourceConfig;
        setRuntimeConfigSnapshot(config);
        getRuntimeConfigWriteApplication(event)?.claim()?.settle("applied");
      });
      const { cron, stop } = createDeletionCron(state);
      const cronAdd = vi.spyOn(cron, "add");
      const events: Array<{ stage: string; agentId: string }> = [];
      const dedupe = new Map<string, DedupeEntry>();
      const owner = "original-browser";
      let request = 0;
      try {
        await run({
          state,
          config: () => config,
          root: state.path("registry-artifact"),
          cron,
          cronAddCount: () => cronAdd.mock.calls.length,
          events,
          workspace: (agentId) => config.agents!.entries![agentId]!.workspace!,
          status: async (requestId, agentId, recoveryScope = owner) => {
            const respond = vi.fn<RespondFn>();
            await templatesAddHandlers["templates.add.status"]!({
              req: { type: "req", id: "observe", method: "templates.add.status" },
              params: { requestId, agentId },
              client: { connId: "replacement-connection", recoveryScope },
              context: { dedupe },
              respond,
            } as unknown as GatewayRequestHandlerOptions);
            expect(respond.mock.calls[0]?.[0]).toBe(true);
            return respond.mock.calls[0]![1];
          },
          add: async (params, timeZone) => {
            const respond = vi.fn<RespondFn>();
            await templatesAddHandlers["templates.add.apply"]!({
              req: { type: "req", id: `add-${++request}`, method: "templates.add.apply" },
              params,
              respond,
              client: {
                connId: "administrator",
                recoveryScope: owner,
                connect: {
                  role: "operator",
                  scopes: ["operator.admin"],
                  client: { mode: "ui", timeZone },
                },
              },
              context: {
                dedupe,
                getRuntimeConfig: () => config,
                readPreparedModelsList: async () => {
                  if (hostModels instanceof Error) {
                    throw hostModels;
                  }
                  return { models: hostModels };
                },
                broadcastToConnIds: (_event: string, payload: { stage: string; agentId: string }) =>
                  events.push({ stage: payload.stage, agentId: payload.agentId }),
                cron,
              },
              isWebchatConnect: () => false,
            } as unknown as GatewayRequestHandlerOptions);
            expect(respond).toHaveBeenCalledOnce();
            return respond.mock.calls[0]!;
          },
        });
      } finally {
        unsubscribe();
        await stop();
      }
    },
  );
}
