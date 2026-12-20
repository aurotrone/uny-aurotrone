import type { EngineConnection } from "../infra/sql-connection.js";
import type {
  AurotroneStateLeaseAcquisition,
  AurotroneStateLeaseIdentity,
} from "./aurotrone-state-lease.types.js";

export type AurotroneStateLeaseContext = {
  signal: AbortSignal;
  assertCurrent(this: void): void;
  renew?(this: void): void;
  assertOwned(this: void): void;
  assertOwnedAsync?(this: void): Promise<void>;
  assertOwnedInTransaction(database: EngineConnection): void;
  holdWriteFence?(
    this: void,
    database: EngineConnection,
  ): { renew(): string | undefined } | undefined;
};

export type AurotroneStateAsyncLeaseContext = {
  signal: AbortSignal;
  assertCurrent(this: void): void;
  assertOwned(): Promise<void>;
  renew(): Promise<void>;
};

export type AurotroneStateWorkerLeaseContext =
  | AurotroneStateLeaseContext
  | AurotroneStateAsyncLeaseContext;

export type AurotroneStateLeasePreparedCommand = "plugins.metadata.index.refresh";

export type AurotroneStateLeaseLifecycleOperations = {
  "stateLease.acquire": {
    input: {
      identity: AurotroneStateLeaseIdentity;
      leaseMs: number;
      operationLabel: string;
      prepareCommand?: AurotroneStateLeasePreparedCommand;
      observeExpiry?: true;
      schemaPolicy?: "existing";
      processBound?: boolean;
    };
    output: AurotroneStateLeaseAcquisition;
  };
  "stateLease.verify": {
    input: { identity: AurotroneStateLeaseIdentity };
    output: number;
  };
  "stateLease.renew": {
    input: {
      identity: AurotroneStateLeaseIdentity;
      leaseMs: number;
      operationLabel: string;
    };
    output: number;
  };
  "stateLease.release": {
    input: {
      identity: AurotroneStateLeaseIdentity;
      operationLabel: string;
      databaseIdentity: string;
    };
    output: void;
  };
};
