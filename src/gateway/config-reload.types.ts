import type { ConfigWriteNotification } from "../config/io.js";
import type { RuntimeConfigSnapshotRefreshOptions } from "../config/runtime-snapshot.js";
import type { RuntimeConfigWriteApplicationClaim } from "../config/runtime-write-application.js";
import type { ConfigFileSnapshot, AurotroneConfig } from "../config/types.aurotrone.js";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import type { GatewayScheduler } from "../infra/gateway-scheduler.js";
import type { GatewayReloadPlan } from "./config-reload-plan.js";
import type { GatewayHotReloadApplication } from "./config-reload-status.types.js";

export type GatewayConfigReloadCandidate = {
  config: AurotroneConfig;
  compareConfig: AurotroneConfig;
  persistedHash: ConfigFileSnapshot["hash"];
  origin: "write" | "file";
  afterWrite?: ConfigWriteNotification["afterWrite"];
  preparedCandidate?: ConfigWriteNotification["preparedCandidate"];
  runtimeRefresh?: RuntimeConfigSnapshotRefreshOptions;
  application?: RuntimeConfigWriteApplicationClaim;
  carriedApplications?: RuntimeConfigWriteApplicationClaim[];
  epoch: number;
  snapshot: ConfigFileSnapshot;
};

export type GatewayConfigReloadTransactionOwnership = {
  isCurrent: () => boolean;
  hasNewerSourceObservation: () => boolean;
  checkpoint: () => Promise<void>;
  withRestartPreparation: <T>(
    run: (ownership: GatewayConfigReloadTransactionOwnership) => Promise<T>,
  ) => Promise<T>;
  assertInvokerOwned?: () => void;
  markRuntimeCommitted: (runtimeConfig: AurotroneConfig, plan: GatewayReloadPlan) => void;
  commitRuntimeEnv: () => void;
  publishRuntimeEnv: () => void;
  rollbackRuntimeEnv: () => void;
  reapplyRuntimeOverlays: (config: AurotroneConfig) => AurotroneConfig;
  runtimeEnv?: NonNullable<ConfigWriteNotification["preparedCandidate"]>["runtimeEnv"];
  runtimeRefresh?: RuntimeConfigSnapshotRefreshOptions;
};

export type PluginInstallRecords = Record<string, PluginInstallRecord>;

export type GatewayConfigReloaderOptions = {
  scheduler: GatewayScheduler;
  initialConfig: AurotroneConfig;
  initialCompareConfig?: AurotroneConfig;
  initialSnapshotRawHash: string | null;
  initialAuthoredConfig: unknown;
  initialIncludedPaths?: readonly string[];
  initialSnapshotValid: boolean;
  initialSnapshotIssues: ConfigFileSnapshot["issues"];
  testDebounceMs?: number;
  onWatcherReady?: () => void;
  onReloadEnabledChange?: (enabled: boolean) => void;
  prepareConfigCandidate?: (params: {
    runtimeConfig: AurotroneConfig;
    sourceConfig: AurotroneConfig;
    previousSourceConfig: AurotroneConfig;
  }) => Promise<{
    runtimeConfig: AurotroneConfig;
    compareConfig: AurotroneConfig;
    runtimeEnv?: NonNullable<ConfigWriteNotification["preparedCandidate"]>["runtimeEnv"];
    reapplyRuntimeOverlays?: (config: AurotroneConfig) => AurotroneConfig;
    reapplyCompareOverlays?: (config: AurotroneConfig) => AurotroneConfig;
  }>;
  readSnapshot: typeof import("../config/io.js").readConfigFileSnapshotForRuntimeTransaction;
  onConfigCandidateObserved?: () => void;
  onConfigChange?: (plan: GatewayReloadPlan, nextConfig: AurotroneConfig) => void | Promise<void>;
  onConfigApplied?: GatewayConfigReloaderOptions["onConfigChange"];
  onRuntimeConfigCommitted?: (plan: GatewayReloadPlan, nextConfig: AurotroneConfig) => void;
  onConfigRevisionApplied?: (hash: string) => void;
  hasOutstandingGatewayRestart?: () => boolean;
  onConfigAccepted?: (
    nextConfig: AurotroneConfig,
    ownership: GatewayConfigReloadTransactionOwnership,
    sourceConfig: AurotroneConfig,
    acceptance: {
      runtimeApplied: boolean;
      publishSource?: () => Promise<void>;
    },
  ) => void | Promise<void>;
  onEffectiveConfigUnchanged?: (
    nextConfig: AurotroneConfig,
    ownership: GatewayConfigReloadTransactionOwnership,
    sourceConfig: AurotroneConfig,
  ) => Promise<{
    rollback: () => Promise<void>;
    commit?: () => void;
  }>;
  onConfigCandidateCommitted?: (info: {
    path: string;
    persistedHash: string | null;
    changedPaths: readonly string[];
  }) => void;
  onNoopConfigCommit: (
    ...args: Parameters<GatewayConfigReloaderOptions["onHotReload"]>
  ) => Promise<void | GatewayHotReloadApplication>;
  onHotReload: (
    plan: GatewayReloadPlan,
    nextConfig: AurotroneConfig,
    ownership: GatewayConfigReloadTransactionOwnership,
    sourceConfig: AurotroneConfig,
  ) => Promise<GatewayHotReloadApplication>;
  onRestart: (
    ...args: Parameters<GatewayConfigReloaderOptions["onHotReload"]>
  ) => void | Promise<void>;
  runTransaction?: <T>(run: () => Promise<T>) => Promise<T>;
  promoteSnapshot?: (snapshot: ConfigFileSnapshot, reason: string) => Promise<boolean>;
  initialPluginInstallRecords?: PluginInstallRecords;
  readPluginInstallRecords?: () => Promise<PluginInstallRecords>;
  subscribeToWrites?: (listener: (event: ConfigWriteNotification) => void) => () => void;
  log: {
    info: (msg: string) => void;
    warn: (msg: string) => void;
    error: (msg: string) => void;
  };
  watchPath: string;
};
