import type { CronRuntimeAuthority } from "../runtime-authority.js";
import type { CronScheduledToolPolicy } from "../scheduled-tool-policy.js";
import type { CronAddOptions } from "../service/job-options.types.js";
import type { CronNotificationIntent } from "../service/notification-intents.js";
import type { CronJobCreate, CronJobPatch, CronStoredJob, CronStoreFile } from "../types.js";
import type { CronRunRecoveryOutcome } from "./run-recovery.types.js";
import type { CronSchedulerSnapshot } from "./scheduler-actor.types.js";

type CronJobMutationOptions = Pick<
  CronAddOptions,
  | "pluginCommand"
  | "pluginCommandSourceDigest"
  | "streamSandbox"
  | "streamOperatorSource"
  | "enabledExplicit"
  | "keepDeclarationFor"
  | "systemOwned"
  | "createdActor"
  | "inferenceBinding"
  | "sourceConversation"
  | "operatorSource"
  | "directGatewayCapture"
  | "operatorSourceExecutionRevision"
  | "skillLibrarySelections"
  | "toolsAllowProvenance"
  | "toolsAllowExecTarget"
> & {
  scheduledToolPolicy?: CronScheduledToolPolicy | null;
  bindSourceConversation?: NonNullable<CronStoredJob["sourceConversation"]>;
  watchedCommandExited?: true;
  offerOwnerProfileId?: string | null;
  expectedOfferedOwner?: string;
  requireOwnerReauthorization?: true;
  reauthorizeAurotroneId?: true;
  operatorSourceCaptured?: true;
  adoptPersonalOwner?: CronStoredJob["owner"];
  captured: boolean;
  runtimeAuthority?: CronRuntimeAuthority;
};

export type CronReauthorization = {
  id: string;
  revision: string;
  operatorSource: NonNullable<CronStoredJob["operatorSource"]>["source"];
  operatorSourceExecutionRevision: string;
  streamOperatorSource?: CronStoredJob["streamOperatorSource"];
  sourceConversation?: CronStoredJob["sourceConversation"];
};

export type CronReauthorizationResult = {
  restored: { id: string; enabled: boolean }[];
  skipped: { id: string; reason: "unavailable" | "running" | "changed" | "approval-required" }[];
};

export type CronJobMutation =
  | { kind: "reauthorize-aurotrone-id"; jobs: CronReauthorization[] }
  | {
      kind: "suspend-aurotrone-id";
      lineage: import("../service/aurotrone-id-impact.js").AurotroneIdScheduleLineage;
    }
  | {
      kind: "add";
      createdAtMs?: number;
      input: CronJobCreate;
      matchingJobIds?: string[];
      options: CronJobMutationOptions;
    }
  | { kind: "update"; id: string; patch: CronJobPatch; options: CronJobMutationOptions }
  | { kind: "remove"; ids: string[]; systemOwned?: boolean };

export type CronJobMutationSnapshot = {
  nowMs: number;
  scheduler?: CronSchedulerSnapshot;
};

export type CronJobMutationPlan = {
  previous: CronStoreFile;
  next: CronStoreFile;
  job?: CronStoredJob;
  reauthorization?: CronReauthorizationResult;
  created?: boolean;
  updated?: boolean;
  notifications: CronNotificationIntent[];
  logs: CronRunRecoveryOutcome["logs"];
};
