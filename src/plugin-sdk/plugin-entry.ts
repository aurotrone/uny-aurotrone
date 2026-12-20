import { emptyPluginConfigSchema } from "../plugins/config-schema.js";
import type {
  AurotronePluginConfigSchema,
  AurotronePluginDefinition,
  ProviderBuiltInModelSuppressionContext as ProviderBuiltInModelSuppressionContextType,
} from "../plugins/types.js";
import { createCachedLazyValueGetter } from "./lazy-value.js";

export type {
  StorageProvider,
  StorageProviderOpenParams,
  StorageBackend,
  StorageObjectInfo,
} from "../storage/types.js";
export type {
  PluginCapabilityCatalogContext,
  PluginCapabilityCatalogEntry,
  PluginCapabilityCatalogHostContext,
  PluginCapabilityCatalogHostEntry,
} from "../plugins/capability-catalog-context.types.js";
export type { PluginCapabilityCatalog } from "../plugins/capability-catalog.types.js";
export type { AurotroneConfig } from "../config/types.aurotrone.js";
export type {
  SuggestedWorkerProfile,
  WorkerProfileSuggestionDiscovery,
} from "../plugins/worker-profile-suggestion.types.js";

export type {
  AgentHarness,
  AgentPromptGuidance,
  AgentPromptGuidanceEntry,
  AgentPromptSurfaceKind,
  AnyAgentTool,
  MediaUnderstandingProviderPlugin,
  MigrationApplyResult,
  MigrationDetection,
  MigrationItem,
  MigrationPlan,
  MigrationProviderContext,
  MigrationProviderPlugin,
  MigrationSummary,
  AurotroneGatewayDiscoveryAdvertiseContext,
  AurotroneGatewayDiscoveryService,
  AurotronePluginApi,
  AurotronePluginCommandDefinition,
  AurotronePluginConfigSchema,
  AurotronePluginDefinition,
  AurotronePluginHttpRouteHandler,
  AurotronePluginNodeHostCommand,
  AurotronePluginNodeHostCommandAvailabilityContext,
  AurotronePluginNodeInvokePolicy,
  AurotronePluginNodeInvokePolicyContext,
  AurotronePluginNodeInvokePolicyResult,
  AurotronePluginReloadRegistration,
  AurotronePluginSecurityAuditCollector,
  AurotronePluginSecurityAuditContext,
  AurotronePluginService,
  AurotronePluginServiceContext,
  AurotronePluginServiceContextV2,
  AurotronePluginServiceV2,
  AurotronePluginServiceV3,
  AurotronePluginServiceContextV3,
  PluginServiceSessionWorkV1,
  PluginServiceSessionWorkContextV1,
  AurotronePluginToolContext,
  AurotronePluginToolFactory,
  PluginAgentEventEmitParams,
  PluginAgentEventEmitResult,
  PluginAgentEventSubscriptionRegistration,
  PluginAgentTurnPrepareEvent,
  PluginAgentTurnPrepareResult,
  PluginCommandContext,
  PluginCommandResult,
  PluginControlUiDescriptor,
  PluginHeartbeatPromptContributionEvent,
  PluginHeartbeatPromptContributionResult,
  PluginJsonValue,
  PluginLogger,
  PluginNextTurnInjection,
  PluginNextTurnInjectionEnqueueResult,
  PluginNextTurnInjectionRecord,
  PluginRunContextGetParams,
  PluginRunContextPatch,
  PluginRuntimeLifecycleRegistration,
  PluginServiceSchedulerV1,
  PluginSessionActionContext,
  PluginSessionActionRegistration,
  PluginSessionActionResult,
  PluginSessionAttachmentParams,
  PluginSessionAttachmentResult,
  PluginSessionExtensionProjection,
  PluginSessionExtensionRegistration,
  PluginSessionSchedulerJobHandle,
  PluginSessionSchedulerJobRegistration,
  PluginSessionTurnScheduleParams,
  PluginSessionTurnUnscheduleByTagParams,
  PluginSessionTurnUnscheduleByTagResult,
  PluginToolMetadataRegistration,
  PluginTrustedToolPolicyRegistration,
  ProviderApplyConfigDefaultsContext,
  ProviderAugmentModelCatalogContext,
  ProviderAppGuidedSetup,
  ProviderAppGuidedSetupCandidate,
  ProviderAppGuidedSetupContext,
  ProviderAuthContext,
  ProviderAuthDoctorHintContext,
  ProviderAuthMethod,
  ProviderAuthMethodNonInteractiveContext,
  ProviderAuthResult,
  ProviderBuildMissingAuthMessageContext,
  ProviderBuildUnknownModelHintContext,
  ProviderBuiltInModelSuppressionResult,
  ProviderCacheTtlEligibilityContext,
  ProviderCatalogContext,
  ProviderCatalogResult,
  ProviderDefaultThinkingPolicyContext,
  ProviderDeferSyntheticProfileAuthContext,
  ProviderFailoverErrorContext,
  ProviderFetchUsageSnapshotContext,
  ProviderModernModelPolicyContext,
  ProviderNormalizeConfigContext,
  ProviderNormalizeModelIdContext,
  ProviderNormalizeResolvedModelContext,
  ProviderNormalizeToolSchemasContext,
  ProviderNormalizeTransportContext,
  ProviderPlugin,
  ProviderPrepareDynamicModelContext,
  ProviderPrepareExtraParamsContext,
  ProviderPrepareRuntimeAuthContext,
  ProviderPrepareRuntimeAuthContextV2,
  ProviderRuntimeAuthModel,
  ProviderPreparedRuntimeAuth,
  ProviderReconcileLocalServiceContext,
  ProviderReasoningOutputMode,
  ProviderReasoningOutputModeContext,
  ProviderReplayPolicy,
  ProviderReplayPolicyContext,
  ProviderReplaySessionEntry,
  ProviderReplaySessionState,
  ProviderReplaySessionStateV2,
  ProviderResolveConfigApiKeyContext,
  ProviderResolveDynamicModelContext,
  ProviderResolveTransportTurnStateContext,
  ProviderResolveUsageAuthContext,
  ProviderResolveWebSocketSessionPolicyContext,
  ProviderResolvedUsageAuth,
  ProviderSanitizeReplayHistoryContext,
  ProviderSanitizeReplayHistoryContextV2,
  ProviderThinkingPolicyContext,
  ProviderThinkingProfile,
  ProviderToolSchemaDiagnostic,
  ProviderTransportTurnState,
  ProviderUsageAuthToken,
  ProviderValidateReplayTurnsContext,
  ProviderWebSocketSessionPolicy,
  ProviderWrapStreamFnContext,
  RealtimeTranscriptionProviderPlugin,
  SpeechProviderPlugin,
  TranscriptSourceProvider,
  UnifiedModelCatalogProviderContext,
  UnifiedModelCatalogProviderPlugin,
  WorkerDesktopApp,
  WorkerDesktopEndpoint,
  WorkerLease,
  WorkerLeaseStatus,
  WorkerResourceReceipt,
  WorkerRetentionObservation,
  WorkerRetentionOperation,
  WorkerRetentionPolicy,
  WorkerMachineOption,
  WorkerProfile,
  WorkerProvider,
  WorkerSshEndpoint,
  WorkerSshIdentity,
  WorkerSshIdentityRequest,
} from "../plugins/types.js";

export type ProviderBuiltInModelSuppressionContext = ProviderBuiltInModelSuppressionContextType;

export type {
  AurotronePluginGatewayEventScope,
  AurotronePluginGatewayEvents,
} from "../plugins/gateway-events.js";
export { WorkerProviderError } from "../plugins/capability-provider.types.js";

export type {
  PluginConversationBinding,
  PluginConversationBindingResolvedEvent,
  PluginConversationBindingRequestParams,
  PluginConversationBindingRequestResult,
} from "../plugins/conversation-binding.types.js";
export type {
  PluginHookInboundClaimContext,
  PluginHookInboundClaimEvent,
  PluginHookInboundClaimResult,
  PluginHookInboundMessageMetadata,
  PluginHookLocation,
  PluginHookMediaFact,
  PluginHookMessageReceivedEvent,
  PluginHookProviderUpdate,
  PluginHookSkillArtifact,
  PluginHookSkillChangedEvent,
  PluginHookSkillContext,
} from "../plugins/hook-types.js";
export type {
  ProviderModelProfileClassesContext,
  ProviderModelProfileExtraParamsContext,
} from "./provider-model-types.js";
export type { ProviderRuntimeModel } from "../plugins/provider-runtime-model.types.js";
export type {
  UnifiedModelCatalogEntry,
  UnifiedModelCatalogKind,
  UnifiedModelCatalogSource,
} from "@aurotrone/model-catalog-core/model-catalog-types";

export {
  buildJsonPluginConfigSchema,
  buildPluginConfigSchema,
  emptyPluginConfigSchema,
} from "../plugins/config-schema.js";

type DefinePluginEntryOptions = {
  id: string;
  name: string;
  description: string;
  /**
   * @deprecated Declare exclusive plugin kind in `aurotrone.plugin.json` via
   * manifest `kind`. Runtime-entry `kind` remains only as a compatibility
   * fallback for older plugins.
   */
  kind?: AurotronePluginDefinition["kind"];
  configSchema?: AurotronePluginConfigSchema | (() => AurotronePluginConfigSchema);
  reload?: AurotronePluginDefinition["reload"];
  nodeHostCommands?: AurotronePluginDefinition["nodeHostCommands"];
  securityAuditCollectors?: AurotronePluginDefinition["securityAuditCollectors"];
  register: NonNullable<AurotronePluginDefinition["register"]>;
};

type DefinedPluginEntry = Omit<DefinePluginEntryOptions, "configSchema"> & {
  configSchema: AurotronePluginConfigSchema;
};

/**
 * Canonical entry helper for non-channel plugins.
 *
 * Use this for provider, tool, command, service, memory, and context-engine
 * plugins. Channel plugins should use `defineChannelPluginEntry(...)` from
 * `aurotrone/plugin-sdk/core` so they inherit the channel capability wiring.
 *
 * @experimental Pin and test Aurotrone host versions; existing compatibility windows still apply.
 */
export function definePluginEntry({
  id,
  name,
  description,
  kind,
  configSchema = emptyPluginConfigSchema,
  reload,
  nodeHostCommands,
  securityAuditCollectors,
  register,
}: DefinePluginEntryOptions): DefinedPluginEntry {
  const getConfigSchema = createCachedLazyValueGetter(configSchema);
  return {
    id,
    name,
    description,
    ...(kind ? { kind } : {}),
    ...(reload ? { reload } : {}),
    ...(nodeHostCommands ? { nodeHostCommands } : {}),
    ...(securityAuditCollectors ? { securityAuditCollectors } : {}),
    get configSchema() {
      return getConfigSchema();
    },
    register,
  };
}

export type {
  PluginHookBeforeChannelIngressContext,
  PluginHookBeforeChannelIngressEvent,
  PluginHookBeforeChannelIngressResult,
} from "../plugins/hook-message.types.js";
export type {
  PluginHookBeforeModelRequestEvent,
  PluginHookBeforeModelRequestResult,
} from "../plugins/hook-model.types.js";
export type {
  PluginMetricFamily,
  PluginMetricFamilyDeclaration,
  PluginMetricLabels,
  PluginMetrics,
} from "../plugins/plugin-metrics.js";

export type {
  RepositoryIntegration,
  RepositoryActor,
  RepositoryOperation,
  RepositoryCredentialScope,
  RepositoryConnectionIdentity,
  RepositoryAdmission,
} from "../plugins/repository-integration.types.js";
