import { vi } from "vitest";
import { stubTool } from "./fast-tool-stubs.js";

function stubActionTool(name: string, actions: string[]) {
  return {
    ...stubTool(name),
    parameters: {
      type: "object" as const,
      properties: {
        action: {
          type: "string" as const,
          enum: actions,
        },
      },
      required: ["action"],
    },
  };
}

const coreTools = [
  stubActionTool("canvas", ["create", "read"]),
  stubActionTool("nodes", ["list", "invoke"]),
  stubActionTool("automations", ["schedule", "cancel"]),
  stubActionTool("message", ["send", "reply"]),
  stubActionTool("gateway", ["config.get", "config.schema.lookup"]),
  stubTool("aurotrone"),
  stubActionTool("agents_list", ["list", "show"]),
  stubActionTool("sessions_list", ["list", "show"]),
  stubActionTool("sessions_history", ["read", "tail"]),
  stubActionTool("sessions_search", ["search", "find"]),
  stubTool("conversations_list"),
  stubTool("conversations_send"),
  stubTool("conversations_turn"),
  stubActionTool("sessions_send", ["send", "reply"]),
  stubActionTool("sessions_spawn", ["spawn", "handoff"]),
  stubActionTool("subagents", ["list", "show"]),
  stubActionTool("session_status", ["get", "show"]),
  stubTool("skill_workshop"),
  stubActionTool("browser", ["status", "snapshot"]),
  stubTool("tts"),
  stubTool("image_generate"),
  stubTool("video_generate"),
  stubTool("web_fetch"),
  stubTool("view_image"),
  stubTool("pdf"),
];

const createAurotroneToolsMock = vi.fn(
  (options?: { recordToolPrepStage?: (name: string) => void }) => {
    options?.recordToolPrepStage?.("aurotrone-tools:test-helper");
    return coreTools.map((tool) => Object.assign({}, tool));
  },
);

// mock-isolation: Policy fixtures use synthetic tools while retaining the real client-capability filter.
vi.mock("../aurotrone-tools.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../aurotrone-tools.js")>();
  return {
    createAurotroneTools: createAurotroneToolsMock,
    createAurotroneToolsAsync: async (...args: Parameters<typeof createAurotroneToolsMock>) =>
      createAurotroneToolsMock(...args),
    createAurotroneToolsWithPreparation: async (
      options: Parameters<typeof actual.createAurotroneToolsWithPreparation>[0],
    ) => createAurotroneToolsMock(options),
    testing: {
      setDepsForTest: () => {},
    },
  };
});
