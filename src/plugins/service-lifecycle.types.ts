import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { GatewayPluginEventBroadcastFn } from "../gateway/server-broadcast-types.js";
import type { GatewayScheduler } from "../infra/gateway-scheduler.js";
import type { PluginRuntimeCapabilityLease } from "./capability-lease.js";
import type { PluginInstanceConsumer } from "./plugin-instance.types.js";
import type { AurotronePluginServiceContext } from "./plugin-registration.types.js";
import type { PluginRegistry, PluginServiceRegistration } from "./registry-types.js";
import type { PluginServiceCronHost } from "./service-cron.js";
import type { PluginServiceSchedulerOwner } from "./service-scheduler.js";

export type PluginServicesHandle = {
  reload: (config: AurotroneConfig, serviceIds: ReadonlySet<string>) => Promise<void>;
  stop: (options?: {
    strict: true;
    deadlineAtMs?: number;
    pluginIds?: ReadonlySet<string>;
  }) => Promise<void | { errors: readonly unknown[] }>;
};

export type StartPluginServicesParams = {
  scheduler: GatewayScheduler;
  registry: PluginRegistry;
  config: AurotroneConfig;
  workspaceDir?: string;
  startupTrace?: NonNullable<AurotronePluginServiceContext["startupTrace"]>;
  broadcastPluginEvent?: GatewayPluginEventBroadcastFn;
  getCronService?: () => PluginServiceCronHost | null | undefined;
  oneShotStopTimeouts?: { eventDrainMs: number; serviceStopMs: number };
  previous?: PluginServicesHandle | null;
  deferStartForPluginIds?: ReadonlySet<string>;
} & (
  | { throwOnStartError: true; onHandle: (handle: PluginServicesHandle) => void }
  | { throwOnStartError?: false; onHandle?: (handle: PluginServicesHandle) => void }
);

export type PreparedPluginServicesParams = Omit<
  StartPluginServicesParams,
  "previous" | "onHandle"
> & {
  owner: PluginServicesOwner;
  publication: { callback: ((handle: PluginServicesHandle) => void) | undefined };
};

export type OwnedPluginService = {
  owner: PluginServicesOwner;
  id: string;
  pluginId: string;
  registration: PluginServiceRegistration;
  registry: PluginRegistry;
  diagnosticsExporter: boolean;
  stop?: () => unknown;
  startup?: Promise<void>;
  startupConsumer?: PluginInstanceConsumer;
  stopping?: Promise<unknown>;
  reloading?: Promise<void>;
  pendingReload?: AurotroneConfig;
  cleaned: boolean;
  cleanupErrors: unknown[];
  cleanupReporting?: Promise<unknown>;
  stopRequested: boolean;
  stopNodeInvocations?: () => void;
  stopControlUiIngress?: () => Promise<void>;
  health: NonNullable<AurotronePluginServiceContext["serviceHealth"]>;
  lease: PluginRuntimeCapabilityLease;
  scheduling: PluginServiceSchedulerOwner;
};

export type PluginServicesOwner = {
  services: OwnedPluginService[];
  attempts: WeakMap<PluginServiceRegistration, OwnedPluginService>;
  registrations: Set<PluginServiceRegistration>;
  stopped: Set<PluginServiceRegistration>;
  closed: boolean;
  resumeReload?: (entry: OwnedPluginService) => void;
};
