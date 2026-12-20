import {
  sameScheduleLineage,
  type ScheduleLineage,
} from "../../gateway/aurotrone-id/schedule-lineage.js";
import {
  decodeGatewayOperatorRecoverySource,
  type OperatorRunRecoverySnapshot,
} from "../../gateway/operator-run-recovery-source.codec.js";
import type { CronStoredJob } from "../types.js";
import { isJobEnabled } from "./jobs-scheduling.js";

export type AurotroneIdScheduleLineage = ScheduleLineage;
export type ScheduledWorkImpact = (
  lineage: AurotroneIdScheduleLineage,
) => { enabled: number; disabled: number } | null;

function cronStreamRequester(job: CronStoredJob) {
  const source = job.streamSandbox?.operatorSource ?? job.streamOperatorSource;
  if (!source || !("kind" in source)) {
    return source;
  }
  return source.kind === "gateway" ? source.snapshot : source;
}

export function requiresCronRecreation(job: CronStoredJob) {
  return Boolean(job.streamSandbox);
}

export function suspendedCronProfile(job: CronStoredJob) {
  if (!job.openAuroIdSuspension) {
    return undefined;
  }
  const stream = cronStreamRequester(job);
  const streamProfile = stream && !("kind" in stream) ? stream.profileId : undefined;
  const profile = job.operatorSource?.source.snapshot.profileId ?? streamProfile;
  if (
    (streamProfile && streamProfile !== profile) ||
    (job.ownerProfileId && job.ownerProfileId !== profile)
  ) {
    return undefined;
  }
  return profile;
}

export function matchesAurotroneIdJob(job: CronStoredJob, lineage: AurotroneIdScheduleLineage) {
  function matches(snapshot: OperatorRunRecoverySnapshot) {
    const authority = snapshot.aurotroneIdPrincipal?.authority;
    if (authority) {
      return sameScheduleLineage(authority, lineage);
    }
    return snapshot.authPolicy?.browserOrigin?.aurotroneIdTunnel ? null : false;
  }
  function matchesExecution() {
    if (job.operatorSource === undefined) {
      return job.requiresOperatorSource ? null : false;
    }
    try {
      return matches(decodeGatewayOperatorRecoverySource(job.operatorSource.source).snapshot);
    } catch {
      return null;
    }
  }
  function matchesStream() {
    const source = cronStreamRequester(job);
    if (!source) {
      return job.schedule.kind === "stream" ? null : false;
    }
    if (!("kind" in source)) {
      return matches(source);
    }
    return source.kind === "unavailable" ? null : false;
  }
  const execution = matchesExecution();
  const stream = matchesStream();
  return execution || stream ? true : execution === null || stream === null ? null : false;
}

export function blockedByAurotroneIdReset(
  state: import("./state.js").CronServiceState,
  current: CronStoredJob,
  queued?: CronStoredJob,
) {
  if (current.openAuroIdSuspension || queued?.openAuroIdSuspension) {
    return true;
  }
  const lineage = state.deps.retiringAurotroneIdLineage?.();
  return (
    lineage !== undefined &&
    (matchesAurotroneIdJob(current, lineage) !== false ||
      (queued !== undefined && matchesAurotroneIdJob(queued, lineage) !== false))
  );
}

export function countAurotroneIdJobs(
  jobs: readonly CronStoredJob[],
  lineage: AurotroneIdScheduleLineage,
) {
  const counts = { enabled: 0, disabled: 0 };
  for (const job of jobs) {
    const affected = matchesAurotroneIdJob(job, lineage);
    if (affected === null) {
      return null;
    }
    if (affected) {
      counts[isJobEnabled(job) ? "enabled" : "disabled"]++;
    }
  }
  return counts;
}
