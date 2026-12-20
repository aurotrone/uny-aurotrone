import path from "node:path";
import { normalizeModuleId } from "vite/module-runner";

const publications: Record<string, string | symbol> = {
  "extensions/google/vertex-adc.ts": Symbol.for("aurotrone.google.vertexAdcTestApi"),
  "src/agents/auth-profiles/mutation-lineage.ts": Symbol.for(
    "aurotrone.runtimeAuthSnapshotsTestApi",
  ),
  "src/agents/auth-profiles/usage.ts": Symbol.for("aurotrone.authProfileUsageTestApi"),
  "src/agents/bash-process-registry.ts": Symbol.for("aurotrone.bashProcessRegistryTestApi"),
  "src/agents/mcp-ui-resource.ts": Symbol.for("aurotrone.mcpUiResourceTestApi"),
  "src/agents/prepared-model-runtime.ts": Symbol.for("aurotrone.preparedModelRuntimeTestApi"),
  "src/agents/session-suspension.ts": Symbol.for("aurotrone.sessionSuspensionTestApi"),
  "src/agents/subagents/registry/subagent-registry.ts": Symbol.for(
    "aurotrone.subagentRegistryTestApi",
  ),
  "src/agents/workspace-legacy-state.ts": Symbol.for("aurotrone.workspaceLegacyStateTestApi"),
  "src/agents/worktrees/run-lease.ts": Symbol.for("aurotrone.worktreeRunLeaseTestApi"),
  "src/auto-reply/usage-bar/template.ts": Symbol.for("aurotrone.usageBarTemplateTestApi"),
  "src/cli/gateway-cli/run.ts": Symbol.for("aurotrone.gatewayRunTestApi"),
  "src/commands/doctor-auth-migration-receipts.ts": Symbol.for(
    "aurotrone.authProfileMigrationReceiptsTestApi",
  ),
  "src/commands/doctor/shared/codex-native-assets.ts": Symbol.for(
    "aurotrone.codexNativeAssetsTestApi",
  ),
  "src/commands/doctor/shared/codex-route-session-repair.ts": Symbol.for(
    "aurotrone.codexRouteSessionRepairTestApi",
  ),
  "src/cron/service/active-run-cancellation.ts": Symbol.for("aurotrone.activeCronTaskRunTestApi"),
  "src/cron/session-reaper.ts": Symbol.for("aurotrone.cronSessionReaperTestApi"),
  "src/flows/doctor-health-contributions.ts": Symbol.for(
    "aurotrone.doctorHealthContributionsTestApi",
  ),
  "src/infra/exec-approvals-sqlite.ts": Symbol.for("aurotrone.execApprovalsStoreTestApi"),
  "src/logging/diagnostic-run-activity.ts": Symbol.for("aurotrone.diagnosticRunActivityTestApi"),
  "src/logging/secret-redaction-registry.ts": Symbol.for("aurotrone.secretRedactionRegistryTestApi"),
  "src/node-host/plugin-node-host.ts": Symbol.for("aurotrone.nodeHostPluginTestApi"),
  "src/plugins/memory-runtime.ts": Symbol.for("aurotrone.memoryRuntimeTestApi"),
  "src/sessions/session-controller.stop.ts": Symbol.for("aurotrone.sessionControllerTestApi"),
  "src/sessions/session-controller.storage.ts": Symbol.for("aurotrone.sessionControllerTestApi"),
  "src/sessions/session-upstream-monitor.ts": Symbol.for("aurotrone.sessionUpstreamMonitorTestApi"),
  "src/skills/runtime/remote-skills.ts": Symbol.for("aurotrone.remoteNodeSkillsTestApi"),
  "src/talk/client-voice-session.ts": Symbol.for("aurotrone.clientVoiceSessionTestApi"),
};

export const repositoryTestApiPublications: ReadonlyMap<string, string | symbol> = new Map(
  Object.entries(publications).map(([source, key]) => [
    normalizeModuleId(path.resolve(import.meta.dirname, "..", source)),
    key,
  ]),
);
