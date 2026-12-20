import type { AurotroneConfig } from "../config/types.aurotrone.js";

export type AurotronePluginNodeHostCommandAvailabilityContext = {
  config: AurotroneConfig;
  env: NodeJS.ProcessEnv;
};

export type AurotronePluginNodeHostCommandIo = {
  emitChunk(chunk: string): Promise<void>;
  onInput(callback: (payloadJSON: string) => void): void;
  frames?: {
    send(message: Uint8Array): Promise<void>;
    onMessage(listener: (message: Uint8Array) => void | Promise<void>): () => void;
  };
  signal: AbortSignal;
};

export type AurotronePluginNodeWorkspace = {
  workspaceDir: string;
  environmentId: string;
  sessionId: string;
  ownerEpoch: number;
  sessionKey: string;
};

export type AurotronePluginNodeWorkspaceLease = {
  workspaceDir: string;
  homeDir?: string;
  release: () => void;
  processEnvironment?: {
    prepare: (sanitizedEnv: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;
    assertCurrent: () => void;
    redactOutput: (text: string) => string;
  };
};

export type AurotronePluginNodeHostCommandContext = {
  sendNodeEvent(event: string, payload: unknown): Promise<unknown>;
  sessionKey?: string;
  signal?: AbortSignal;
  prepareExecAuthorization?: (source: "human-approved" | "session-full") => () => void;
  /** @deprecated Use acquireManagedWorkspaceAsync; final compatibility day: 2026-12-31. Removal in the first January 2027 stable release. */
  acquireManagedWorkspace?: (request: AurotronePluginNodeWorkspace) => {
    workspaceDir: string;
    homeDir?: string;
    release: () => void;
  };
  acquireManagedWorkspaceAsync?: (
    request: AurotronePluginNodeWorkspace,
  ) => Promise<AurotronePluginNodeWorkspaceLease>;
};

type AurotronePluginNodeHostCommandBase = {
  command: string;
  cap?: string;
  dangerous?: boolean;
  prepare?: (context: AurotronePluginNodeHostCommandAvailabilityContext) => Promise<void> | void;
  isAvailable?: (context: AurotronePluginNodeHostCommandAvailabilityContext) => boolean;
  watchAvailability?: (
    context: AurotronePluginNodeHostCommandAvailabilityContext,
    onChange: () => void,
  ) => (() => void | Promise<void>) | void;
  onDisconnect?: () => Promise<void> | void;
  hasActiveWork?: () => boolean;
  computerUse?: (context: AurotronePluginNodeHostCommandAvailabilityContext) => unknown;
  agentTool?: {
    name: string;
    description: string;
    parameters?: Record<string, unknown>;
    defaultPlatforms?: Array<"ios" | "android" | "macos" | "windows" | "linux" | "unknown">;
    mcp?: { server: string; tool: string };
  };
};

export type AurotronePluginNodeHostCommand = AurotronePluginNodeHostCommandBase & {
  duplex?: boolean | "optional";
  handle: (
    paramsJSON?: string | null,
    io?: AurotronePluginNodeHostCommandIo,
    context?: AurotronePluginNodeHostCommandContext,
  ) => Promise<string>;
};
