import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import type { Result } from "@aurotrone/normalization-core/result";
import type { Command } from "commander";
import type { MessageReceipt } from "../channels/message/types.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { ApprovalScope } from "../infra/approval-scope.js";
import type { InternalDiagnosticEventInterest } from "../infra/diagnostic-event-listener-presence.js";
import type {
  DiagnosticEventPrivateData,
  DiagnosticEventInput,
  DiagnosticEventMetadata,
  DiagnosticEventPayload,
} from "../infra/diagnostic-events.js";
import type { DiagnosticTracePropagationBridge as DiagnosticTracePropagationBridgeContract } from "../infra/diagnostic-trace-propagation.js";
import type { SecurityAuditFinding } from "../security/audit.types.js";
import type { DeliveryContext } from "../utils/delivery-context.types.js";
import type { PluginLogger } from "./logger-types.js";
import type { PluginManifestCliCommand } from "./manifest-types.js";
import type { PluginServiceSchedulerV1 } from "./service-scheduler.types.js";
import type { AurotronePluginNodeWorkspace } from "./types.node-host.js";

export type { PluginServiceSchedulerV1 } from "./service-scheduler.types.js";

export type PluginInteractiveRegistration<
  TContext = unknown,
  TChannel extends string = string,
  TResult = {
    handled?: boolean;
  } | void,
> = {
  channel: TChannel;
  namespace: string;
  handler: (ctx: TContext) => Promise<TResult> | TResult;
};

export type PluginInteractiveHandlerRegistration = PluginInteractiveRegistration;

export type AurotronePluginHttpRouteAuth = "gateway" | "plugin";
export type AurotronePluginHttpRouteMatch = "exact" | "prefix";
export type AurotronePluginGatewayRuntimeScopeSurface = "write-default" | "trusted-operator";

export type AurotronePluginHttpRouteHandler = (
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<boolean | void> | boolean | void;

export type AurotronePluginHttpRouteUpgradeHandler = (
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) => Promise<boolean | void> | boolean | void;

export type AurotronePluginHttpRouteParams = {
  path: string;
  handler: AurotronePluginHttpRouteHandler;
  handleUpgrade?: AurotronePluginHttpRouteUpgradeHandler;
  auth: AurotronePluginHttpRouteAuth;
  match?: AurotronePluginHttpRouteMatch;
  gatewayRuntimeScopeSurface?: AurotronePluginGatewayRuntimeScopeSurface;
  nodeCapability?: {
    surface: string;
    ttlMs?: number;
  };
  replaceExisting?: boolean;
};

export type WidgetPresenterContext = Readonly<{
  messageChannel?: string;
  accountId?: string;
  deliveryContext?: Readonly<DeliveryContext>;
  nativeChannelId?: string;
  currentChannelId?: string;
  currentMessagingTarget?: string;
  currentMessageId?: string;
  sessionKey?: string;
}>;

export type WidgetPresenterDocument = Readonly<{
  kind: "html";
  html: string;
  source: string;
  hostedUrl?: string;
}>;

export type WidgetPresentationError =
  | { code: "no_eligible_node"; message: string }
  | { code: "node_error"; message: string; nodeId?: string }
  | { code: "unavailable"; message: string }
  | { code: "presentation_error"; message: string };

export type WidgetPresentationSuccess =
  | { kind: "node"; nodeId: string; nodeName?: string }
  | {
      kind: "message";
      receipt: MessageReceipt;
      updated?: boolean;
      notes?: readonly string[];
    };

export type WidgetPresenter = {
  description: string;
  availability: (
    context: WidgetPresenterContext,
  ) => Promise<Result<{ available: true }, WidgetPresentationError>>;
  present: (params: {
    document: WidgetPresenterDocument;
    title: string;
    name: string;
    state?: string;
    context: WidgetPresenterContext;
  }) => Promise<Result<WidgetPresentationSuccess, WidgetPresentationError>>;
} & (
  | {
      target: "node_panel";
      match?: never;
      capabilities?: never;
    }
  | {
      target: "current_channel";
      match: (context: WidgetPresenterContext) => boolean;
      capabilities: Readonly<{
        sourceKinds: readonly string[];
        maxSourceBytes?: number;
        authoringGuidance?: string;
        state?: Readonly<{ maxBytes: number; description: string }>;
      }>;
    }
);

export type AurotronePluginCliContext = {
  program: Command;
  parentPath: readonly string[];
  config: AurotroneConfig;
  workspaceDir?: string;
  logger: PluginLogger;
};

export type AurotronePluginCliRegistrar = (ctx: AurotronePluginCliContext) => void | Promise<void>;

type AurotronePluginCliCommandDescriptor = PluginManifestCliCommand;

export type AurotronePluginCliRootCommandDescriptor = AurotronePluginCliCommandDescriptor & {
  machineOutput?: (params: { argv: readonly string[]; stdoutIsTTY: boolean }) => boolean;
};

export type AurotronePluginCliRegistrationOptions =
  | {
      parentPath?: readonly [];
      commands?: readonly string[];
      descriptors?: readonly AurotronePluginCliRootCommandDescriptor[];
    }
  | {
      parentPath?: readonly string[];
      commands?: readonly string[];
      descriptors?: readonly AurotronePluginCliCommandDescriptor[];
    };

export type AurotronePluginNodeCliFeatureOptions = {
  commands?: string[];
  descriptors?: AurotronePluginCliCommandDescriptor[];
};

export type AurotronePluginReloadRegistration = {
  restartPrefixes?: string[];
  hotPrefixes?: string[];
  noopPrefixes?: string[];
};

export type {
  AurotronePluginNodeHostCommand,
  AurotronePluginNodeHostCommandAvailabilityContext,
  AurotronePluginNodeHostCommandIo,
} from "./types.node-host.js";

export type AurotronePluginNodeInvokeTransportResult =
  | {
      ok: true;
      payload?: unknown;
      payloadJSON?: string | null;
    }
  | {
      ok: false;
      code?: string;
      message: string;
      details?: Record<string, unknown>;
    };

type AurotronePluginNodeInvokeApprovalDecision = "allow-once" | "allow-always" | "deny";

export type AurotronePluginNodeInvokePolicyContext = {
  runId?: string;
  toolCallId?: string;
  nodeId: string;
  command: string;
  params: unknown;
  timeoutMs?: number;
  idempotencyKey?: string;
  config: AurotroneConfig;
  pluginConfig?: Record<string, unknown>;
  node?: {
    nodeId: string;
    displayName?: string;
    platform?: string;
    deviceFamily?: string;
    caps?: string[];
    commands?: string[];
  };
  client?: {
    connId?: string;
    scopes?: string[];
  } | null;
  risk?: {
    level: "ordinary" | "high";
    family: string;
  };
  approvals?: {
    request: (input: {
      title: string;
      description: string;
      scope?: ApprovalScope;
      severity?: "info" | "warning" | "critical";
      toolName?: string;
      toolCallId?: string;
      agentId?: string;
      sessionKey?: string;
      allowedDecisions?: readonly AurotronePluginNodeInvokeApprovalDecision[];
      timeoutMs?: number;
    }) => Promise<{
      id?: string;
      decision?: AurotronePluginNodeInvokeApprovalDecision | null;
      reviewerId?: string;
    }>;
  };
  invokeNodeWithSessionFull?: (input: {
    workspace: AurotronePluginNodeWorkspace;
    createParams: () => unknown;
  }) => Promise<AurotronePluginNodeInvokeTransportResult | undefined>;
  invokeNode: (input?: {
    params?: unknown;
    workspace?: AurotronePluginNodeWorkspace;
    timeoutMs?: number;
    idempotencyKey?: string;
  }) => Promise<AurotronePluginNodeInvokeTransportResult>;
};

export type AurotronePluginNodeInvokePolicyResult =
  | Extract<AurotronePluginNodeInvokeTransportResult, { ok: true }>
  | (Extract<AurotronePluginNodeInvokeTransportResult, { ok: false }> & {
      unavailable?: boolean;
    });

export type AurotronePluginNodeInvokePolicy = {
  commands: string[];
  allowLocalMcpTool?: (ctx: {
    nodeId: string;
    server: string;
    tool: string;
    pluginConfig?: Record<string, unknown>;
  }) => boolean;
  defaultPlatforms?: Array<"ios" | "android" | "macos" | "windows" | "linux" | "unknown">;
  dangerous?: boolean;
  standingApproval?: {
    kind: "placement";
    scope: string;
  };
  foregroundRestrictedOnIos?: boolean;
  classifyRisk?: (
    ctx: Pick<AurotronePluginNodeInvokePolicyContext, "command" | "params">,
  ) => NonNullable<AurotronePluginNodeInvokePolicyContext["risk"]>;
  handle: (
    ctx: AurotronePluginNodeInvokePolicyContext,
  ) => Promise<AurotronePluginNodeInvokePolicyResult> | AurotronePluginNodeInvokePolicyResult;
};

export type AurotronePluginSecurityAuditContext = {
  config: AurotroneConfig;
  sourceConfig: AurotroneConfig;
  env: NodeJS.ProcessEnv;
  stateDir: string;
  configPath: string;
};

export type AurotronePluginSecurityAuditCollector = (
  ctx: AurotronePluginSecurityAuditContext,
) => SecurityAuditFinding[] | Promise<SecurityAuditFinding[]>;

export type AurotroneGatewayDiscoveryAdvertiseContext = {
  machineDisplayName: string;
  gatewayPort: number;
  gatewayTlsEnabled: boolean;
  gatewayTlsFingerprintSha256?: string;
  gatewayDirectReachable: boolean;
  tailnetDns?: string;
  sshPort?: number;
  cliPath?: string;
  minimal: boolean;
};

export type AurotroneGatewayDiscoveryService = {
  id: string;
  advertise: (
    ctx: AurotroneGatewayDiscoveryAdvertiseContext,
  ) => void | Promise<void | { stop?: () => void | Promise<void> }>;
};

export type AurotronePluginServiceHealth = {
  reportFailure: (error: unknown) => void;
  clearFailure: () => void;
};

export type AurotronePluginServiceContext = {
  config: AurotroneConfig;
  workspaceDir?: string;
  stateDir: string;
  logger: PluginLogger;
  serviceHealth?: AurotronePluginServiceHealth;
  catalogExports?: import("./service-catalog-exports.js").PluginServiceCatalogExports;
  scheduler?: PluginServiceSchedulerV1;
  controlUiIngress?: import("./gateway-ingress.types.js").GatewayControlUiIngressFactoryV2;
  getCron?: () =>
    | (import("./hook-gateway.types.js").PluginHookGatewayCronService & {
        readEventSources?: () => Promise<
          import("../cron/event-source.js").CronEventSourceSnapshot[]
        >;
        runEvent?: (
          id: string,
          input: Omit<import("../cron/event-source.js").CronEventRunOptions, "commitGuard"> & {
            assertCurrent: () => void;
          },
        ) => Promise<import("../cron/event-source.js").CronEventRunResult>;
        enqueueRun?: (
          id: string,
          mode?: import("../cron/service/state.js").CronRunMode,
        ) => Promise<import("../cron/service-contract.js").CronServiceRunResult>;
      })
    | undefined;
  mcpEvents?: {
    prepareSource: (input: {
      jobId: string;
      sourceIdentity: string;
      serverName: string;
    }) => Promise<{
      accountId: string;
      principalId: string;
      assertCurrent: () => void;
      revalidate: () => Promise<void>;
      request: (
        method: "server/discover" | "events/list" | "events/subscribe",
        params: Record<string, unknown>,
        signal: AbortSignal,
      ) => Promise<unknown>;
      unsubscribe: (signal: AbortSignal) => Promise<unknown>;
      dispose: () => void;
    }>;
  };
  invokeNode?: (
    params: Omit<
      Parameters<import("./runtime/types.js").PluginRuntime["nodes"]["invoke"]>[0],
      "scopes"
    >,
  ) => Promise<unknown>;
  openNodeDuplex?: (
    params: Omit<
      Parameters<import("./runtime/types.js").PluginRuntime["nodes"]["openDuplex"]>[0],
      "scopes"
    > & { assertCurrent?: () => void },
  ) => ReturnType<import("./runtime/types.js").PluginRuntime["nodes"]["openDuplex"]>;
  gatewayEvents?: import("./gateway-events.js").AurotronePluginGatewayEvents;
  startupTrace?: {
    detail?: (name: string, metrics: ReadonlyArray<readonly [string, number | string]>) => void;
    measure: <T>(name: string, run: () => T | Promise<T>) => Promise<T>;
  };
  internalDiagnostics?: {
    collectAgentCleanupMetrics?: typeof import("../infra/agent-cleanup-metrics.js").collectAgentCleanupMetrics;
    collectAgentRunRegistryMetrics?: typeof import("../infra/agent-run-registry-state.js").collectAgentRunRegistryMetrics;
    readTurnObjectCensus?: typeof import("../infra/turn-object-census.js").readTurnObjectCensus;
    collectOutboundHttpBodyMetrics?: () => {
      read: typeof import("../infra/net/outbound-http-body-metrics.js").getOutboundHttpBodyMetrics;
      stop: () => void;
    };
    onGatewayWsMetrics?: (
      listener: import("../infra/gateway-ws-metrics.js").GatewayWsMetricsListener,
    ) => () => void;
    onWorkerRequestMetrics?: (
      listener: import("../infra/worker-request-diagnostics.js").WorkerRequestMetricsListener,
    ) => () => void;
    onPluginMetrics?: (listener: import("./plugin-metrics.js").PluginMetricsListener) => () => void;
    getRuntimeIdentity?: () => { processInstanceId: string; buildId?: string };
    onGatewayWorkMetrics?: (
      listener: (
        snapshot: import("../infra/gateway-work-metrics.js").GatewayWorkMetricsSnapshot | undefined,
      ) => void,
    ) => () => void;
    emit: (event: DiagnosticEventInput, privateData?: DiagnosticEventPrivateData) => void;
    onEvent: (
      listener: (
        event: DiagnosticEventPayload,
        metadata: DiagnosticEventMetadata,
        privateData: DiagnosticEventPrivateData,
      ) => void,
      filter?: InternalDiagnosticEventInterest<DiagnosticEventPayload["type"]>,
      options?: { includePrivateData?: boolean },
    ) => () => void;
    registerTracePropagationBridge?: (
      bridge: DiagnosticTracePropagationBridgeContract<
        DiagnosticEventPayload,
        DiagnosticEventMetadata
      >,
    ) => () => void;
  };
};

export type AurotronePluginService = {
  apiVersion?: 1;
  id: string;
  validateCronEventOptions?: (options: Readonly<Record<string, unknown>>) => undefined;
  catalogExports?: { allowlistPath: readonly string[] };
  reload?: { configPrefixes: readonly string[] };
  start: (ctx: AurotronePluginServiceContext) => void | Promise<void>;
  stop?: (ctx: AurotronePluginServiceContext) => void | Promise<void>;
};

export type AurotronePluginServiceContextV2 = AurotronePluginServiceContext & {
  scheduler: PluginServiceSchedulerV1;
};

export type AurotronePluginServiceV2 = Omit<
  AurotronePluginService,
  "apiVersion" | "start" | "stop"
> & {
  apiVersion: 2;
  start: (ctx: AurotronePluginServiceContextV2) => void | Promise<void>;
  stop?: (ctx: AurotronePluginServiceContextV2) => void | Promise<void>;
};

export type AurotronePluginChannelRegistration<
  Plugin extends import("../channels/plugins/types.plugin.js").AnyChannelPlugin =
    import("../channels/plugins/types.plugin.js").ChannelPlugin,
> = {
  plugin: Plugin;
};

export type PluginRegistrationMode =
  | "full"
  | "discovery"
  | "tool-discovery"
  | "setup-only"
  | "setup-runtime"
  | "cli-metadata"
  | "memory-backend";

export type {
  PluginServiceSessionWorkV1,
  PluginServiceSessionWorkContextV1,
} from "./service-session-work.types.js";

export type AurotronePluginServiceContextV3 = AurotronePluginServiceContextV2 & {
  sessionWork: import("./service-session-work.types.js").PluginServiceSessionWorkV1;
};

export type AurotronePluginServiceV3 = Omit<
  AurotronePluginService,
  "apiVersion" | "start" | "stop"
> & {
  apiVersion: 3;
  start: (ctx: AurotronePluginServiceContextV3) => void | Promise<void>;
  stop?: (ctx: AurotronePluginServiceContextV3) => void | Promise<void>;
};
