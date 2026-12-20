import { extractErrorCode, toErrorObject } from "@aurotrone/normalization-core/error-coercion";
import {
  formatSqliteErrorCodeSuffix,
  isSqliteLockError,
} from "../infra/sqlite-error-diagnostics.js";
import { SqliteWorkerAdmissionTimeoutError } from "../infra/sqlite-worker-error.js";
import { formatStateLeaseLoss } from "../shared/state-lease-loss-format.js";
import type { StateLeaseLoss } from "../shared/state-lease-loss.js";

export function isRetryableLeaseRenewalError(error: unknown): boolean {
  return isSqliteLockError(error) || error instanceof SqliteWorkerAdmissionTimeoutError;
}

export function formatLeaseRenewalError(error: unknown): string {
  const name = toErrorObject(error, "State lease renewal failed").name;
  const code = extractErrorCode(error);
  const safeCode = code && /^[A-Za-z0-9_-]{1,64}$/u.test(code) ? code : "unknown";
  return `errorName=${/^[A-Za-z][A-Za-z0-9_.]{0,63}$/u.test(name) ? name : "unknown"}, errorCode=${safeCode}${formatSqliteErrorCodeSuffix(error)}`;
}

export type AurotroneStateLeaseErrorCode =
  | "AUROTRONE_STATE_LEASE_INVALID_INPUT"
  | "AUROTRONE_STATE_LEASE_HELD"
  | "AUROTRONE_STATE_LEASE_ABORTED"
  | "AUROTRONE_STATE_LEASE_LOST"
  | "AUROTRONE_STATE_LEASE_STORAGE_FAILED";

type AurotroneStateLeaseAcquisitionFailure =
  | { kind: "held"; holder: { owner: string; epoch: number } }
  | { kind: "store-unavailable"; reason: "sqlite-busy" | "lifecycle-busy" | "storage-error" }
  | { kind: "aborted"; reason: "caller-signal"; elapsedMs: number };

export class AurotroneStateLeaseError extends Error {
  readonly code: AurotroneStateLeaseErrorCode;
  readonly loss?: StateLeaseLoss;

  constructor(
    message: string,
    options: { code: AurotroneStateLeaseErrorCode; cause?: unknown; loss?: StateLeaseLoss },
  ) {
    super(message, { cause: options.cause });
    this.name = "AurotroneStateLeaseError";
    this.code = options.code;
    this.loss = options.loss;
  }
}

export class AurotroneStateLeaseAcquisitionError extends AurotroneStateLeaseError {
  constructor(
    label: string,
    readonly outcome: AurotroneStateLeaseAcquisitionFailure,
    cause?: unknown,
  ) {
    super(
      outcome.kind === "held"
        ? `${label} is held by ${outcome.holder.owner} (lease epoch ${outcome.holder.epoch})`
        : outcome.kind === "aborted"
          ? `${label} acquisition was aborted after ${outcome.elapsedMs} ms by caller signal`
          : `failed to acquire ${label}: store unavailable (${outcome.reason})`,
      {
        code:
          outcome.kind === "held"
            ? "AUROTRONE_STATE_LEASE_HELD"
            : outcome.kind === "aborted"
              ? "AUROTRONE_STATE_LEASE_ABORTED"
              : "AUROTRONE_STATE_LEASE_STORAGE_FAILED",
        cause,
      },
    );
  }
}

export function toAurotroneStateLeaseVerificationError(
  identity: { scope: string; key: string; leaseLabel?: string },
  error: unknown,
): AurotroneStateLeaseError {
  return error instanceof AurotroneStateLeaseError
    ? error
    : new AurotroneStateLeaseError(
        `failed to verify ${identity.leaseLabel ?? "state lease"} ${identity.scope}/${identity.key}`,
        { code: "AUROTRONE_STATE_LEASE_STORAGE_FAILED", cause: error },
      );
}

export function createAurotroneStateLeaseError(
  code: AurotroneStateLeaseErrorCode,
  message: string,
  cause?: unknown,
  loss?: StateLeaseLoss,
): AurotroneStateLeaseError {
  return new AurotroneStateLeaseError(message, { code, cause, loss });
}

export function createAurotroneStateLeaseLostError(
  identity: {
    scope: string;
    key: string;
    leaseLabel?: string;
    renewalTimer?: { dueAt?: number; lateByMs: number };
  },
  cause?: unknown,
  loss?: StateLeaseLoss,
): AurotroneStateLeaseError {
  const timer = identity.renewalTimer;
  const lateByMs = timer
    ? Math.max(timer.lateByMs, timer.dueAt === undefined ? 0 : Date.now() - timer.dueAt)
    : 0;
  const diagnostic =
    loss?.reason === "expired" && lateByMs > 0 ? { ...loss, renewalTimerLateByMs: lateByMs } : loss;
  return new AurotroneStateLeaseError(
    `${identity.leaseLabel ?? "state lease"} ${identity.scope}/${identity.key} was lost${diagnostic ? ` (${formatStateLeaseLoss(diagnostic)})` : ""}; retry the operation`,
    { code: "AUROTRONE_STATE_LEASE_LOST", cause, loss: diagnostic },
  );
}

export function createAurotroneStateLeaseAbortError(
  signal: AbortSignal,
  label: string,
  leaseLabel: string,
): AurotroneStateLeaseError {
  return createAurotroneStateLeaseError(
    "AUROTRONE_STATE_LEASE_ABORTED",
    `${leaseLabel} ${label} was aborted`,
    signal.reason,
  );
}

export function resolveAurotroneStateLeaseOperationError(
  operationError: unknown,
  settledError: unknown,
  authorityError: unknown,
): unknown {
  if (!(authorityError instanceof Error)) {
    return settledError;
  }
  if (settledError !== operationError && authorityError instanceof AurotroneStateLeaseError) {
    const { code, message, loss } = authorityError;
    return createAurotroneStateLeaseError(code, message, settledError, loss);
  }
  return authorityError;
}
