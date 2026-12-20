import type { ConversationRecallContext } from "../agents/conversation-recall.types.js";
import type { ToolFsPolicy } from "../agents/tool-fs-policy.types.js";
import type { AnyAgentTool } from "../agents/tools/common.js";
import type { ConversationReadInvocationOrigin } from "../channels/plugins/conversation-read-origin.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { HookEntry } from "../hooks/types.js";
import type { InputProvenance } from "../sessions/input-provenance.js";
import type { DeliveryContext } from "../utils/delivery-context.types.js";
import type { MemoryAudience } from "./memory-provider-types.js";
import type { PluginRequesterModels } from "./model-catalog.types.js";

export type AurotronePluginActiveModelContext = {
  provider?: string;
  modelId?: string;
  modelRef?: string;
};

export type AurotronePluginToolDelivery = {
  send: (params: { text?: string; mediaUrl?: string }) => Promise<void>;
};

export type AurotronePluginToolSandbox = {
  workspaceDir: string;
  installedSkillRoots: Readonly<Record<string, string>>;
  run: (params: {
    argv: readonly string[];
    input?: string;
    signal?: AbortSignal;
    maxOutputBytes?: number;
  }) => Promise<{ stdout: string; stderr: string; code: number }>;
};

export type AurotronePluginToolModelExecution = {
  readonly cliEntryPath: string;
  run: <T>(
    selection: { model: string | null; explicit: boolean },
    action: (scope: {
      signal: AbortSignal;
      assertCurrent: () => void;
      model: string;
      agentId: string;
    }) => Promise<T>,
    signal?: AbortSignal,
  ) => Promise<T>;
};

export type AurotronePluginToolAuthQuery = {
  credentialType?: "api_key" | "oauth" | "token";
};

type AurotronePluginToolContextBase = {
  config?: AurotroneConfig;
  runtimeConfig?: AurotroneConfig;
  getRuntimeConfig?: () => AurotroneConfig | undefined;
  fsPolicy?: ToolFsPolicy;
  workspaceDir?: string;
  agentDir?: string;
  agentId?: string;
  sessionKey?: string;
  approvalReviewerDeviceIds?: readonly string[];
  sessionId?: string;
  runId?: string;
  inputProvenance?: InputProvenance;
  backgroundRun?: { sourceSessionKey: string; ownerPluginId?: string };
  toolBindings?: Readonly<Record<string, unknown>>;
  activeProjectKeys?: readonly string[];
  conversationRecall?: ConversationRecallContext;
  activeModel?: AurotronePluginActiveModelContext;
  browser?: {
    sandboxBridgeUrl?: string;
    allowHostControl?: boolean;
    allowLocalLoopback?: boolean;
    assertLocalLoopbackCurrent?: () => void;
  };
  messageChannel?: string;
  agentAccountId?: string;
  hasAuthForProvider?: (providerId: string, query?: AurotronePluginToolAuthQuery) => boolean;
  resolveApiKeyForProvider?: (
    providerId: string,
    query?: AurotronePluginToolAuthQuery,
  ) => Promise<string | undefined>;
  deliveryContext?: DeliveryContext;
  delivery?: AurotronePluginToolDelivery;
  nativeChannelId?: string;
  requesterSenderId?: string;
  requesterProfile?: Readonly<{ id: string }>;
  senderIsOwner?: boolean;
  memoryAudience?: MemoryAudience;
  memoryFlush?: { flushId: string };
  resolveUserMessageExcerpt?: (excerpt: string) => string | undefined;
  assertMemoryAudienceCurrent?: () => void;
  assertInvocationCurrent?: () => void;
  assertInputCommitAllowed?: () => void;
  conversationReadOrigin?: ConversationReadInvocationOrigin;
  sandboxed?: boolean;
  assertCompleteResult?: (text: string) => void;
  sandbox?: AurotronePluginToolSandbox;
  modelExecution?: AurotronePluginToolModelExecution;
  oneShotCliRun?: boolean;
};

export type AurotronePluginToolContext<Version extends 1 | 2 = 1> = Version extends 2
  ? AurotronePluginToolContextBase & {
      assertInvocationCurrent: () => void;
      sessionExec?: (input: {
        argv: readonly string[];
        timeoutSeconds?: number;
        signal?: AbortSignal;
      }) => ReturnType<AnyAgentTool["execute"]>;
      runtimeContext?: { models?: PluginRequesterModels };
    }
  : AurotronePluginToolContextBase;

export type AurotronePluginToolFactory<Version extends 1 | 2 = 1> = Version extends 2
  ? {
      contextVersion: 2;
      create: (ctx: AurotronePluginToolContext<2>) => ReturnType<AurotronePluginToolFactory>;
    }
  : (ctx: AurotronePluginToolContext) => AnyAgentTool | AnyAgentTool[] | null | undefined;

export type AurotronePluginToolOptions = {
  name?: string;
  names?: string[];
  optional?: boolean;
  verifyRead?: (result: object) => boolean;
  workspaceAccess?: boolean | "execute";
  promptGuidance?: string;
};

export type AurotronePluginHookOptions = {
  entry?: HookEntry;
  name?: string;
  description?: string;
  register?: boolean;
};
