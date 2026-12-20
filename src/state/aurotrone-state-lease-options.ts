import { MAX_TIMER_TIMEOUT_MS } from "@aurotrone/normalization-core/number-coercion";
import type {
  AurotroneStateAsyncLeaseContext,
  AurotroneStateLeaseContext,
  AurotroneStateLeasePreparedCommand,
} from "./aurotrone-state-lease-context.js";
import { AurotroneStateLeaseError } from "./aurotrone-state-lease-error.js";
import type { AurotroneStateLeaseDatabase } from "./aurotrone-state-lease-storage.js";
import type { AurotroneStateLeaseIdentity } from "./aurotrone-state-lease.types.js";
import type { AurotroneStateWorkerContext } from "./aurotrone-state-worker-context.types.js";

export type AurotroneStateLeaseOptions = {
  scope: string;
  key: string;
  database: AurotroneStateLeaseDatabase;
  leaseMs: number;
  waitMs: number;
  signal?: AbortSignal;
  prepareDatabase?: boolean;
  heartbeat?: "worker";
  processBound?: boolean;
  prepareCommand?: AurotroneStateLeasePreparedCommand;
  leaseLabel?: string;
  operationLabel?: string;
};

export type AurotroneStateLeaseInvocation<T> =
  | {
      kind: "native";
      options: AurotroneStateLeaseOptions;
      run: (lease: AurotroneStateLeaseContext, identity: AurotroneStateLeaseIdentity) => Promise<T>;
    }
  | {
      kind: "worker";
      options: AurotroneStateLeaseOptions;
      context: AurotroneStateWorkerContext;
      run: (
        lease: AurotroneStateAsyncLeaseContext,
        identity: AurotroneStateLeaseIdentity,
      ) => Promise<T>;
    };

const MIN_LEASE_MS = 1_000;
function invalidInput(message: string): AurotroneStateLeaseError {
  return new AurotroneStateLeaseError(message, { code: "AUROTRONE_STATE_LEASE_INVALID_INPUT" });
}

function validateDuration(value: number, label: string, minimum: number, maximum: number): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw invalidInput(`${label} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

function validateNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.includes("\0")) {
    throw invalidInput(`${label} must be a non-empty string without NUL bytes`);
  }
  return value;
}

export function validateAurotroneStateLeaseOptions(options: AurotroneStateLeaseOptions) {
  const database = options.database;
  const leaseLabel =
    options.leaseLabel === undefined
      ? "state lease"
      : validateNonEmptyString(options.leaseLabel, "state lease label");
  const operationLabel =
    options.operationLabel === undefined
      ? "state.lease"
      : validateNonEmptyString(options.operationLabel, "state lease operationLabel");
  return {
    scope: validateNonEmptyString(options.scope, `${leaseLabel} scope`),
    key: validateNonEmptyString(options.key, `${leaseLabel} key`),
    database,
    leaseMs: validateDuration(
      options.leaseMs,
      `${leaseLabel} leaseMs`,
      MIN_LEASE_MS,
      MAX_TIMER_TIMEOUT_MS,
    ),
    waitMs: validateDuration(options.waitMs, `${leaseLabel} waitMs`, 0, MAX_TIMER_TIMEOUT_MS),
    signal: options.signal,
    prepareDatabase: options.prepareDatabase === true,
    heartbeat: options.heartbeat,
    processBound: options.processBound === true,
    leaseLabel,
    operationLabel,
    prepareCommand: database.schemaPolicy === "existing" ? undefined : options.prepareCommand,
  };
}
