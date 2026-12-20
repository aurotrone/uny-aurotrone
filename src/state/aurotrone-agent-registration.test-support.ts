import { afterEach, expect, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { isSessionStoreTopologyChange, sessionChanges } from "../sessions/session-row-changes.js";
import type { AurotroneAgentDatabaseRegistrationCommit } from "./aurotrone-agent-db-contract.js";
import * as registryListing from "./aurotrone-agent-db-registry-listing.js";
import {
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
  resolveAurotroneAgentSqlitePath,
} from "./aurotrone-agent-db.js";
import {
  captureAurotroneStateDatabaseReadAdmission,
  closeAurotroneStateDatabaseAsync,
} from "./aurotrone-state-db-cache.js";
import {
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
} from "./aurotrone-state-db.js";

export function useRegistrationFixture(beforeCleanup = () => {}) {
  const subscriptions = new Set<() => void>();
  const tempDirs = useAutoCleanupTempDirTracker((cleanup) =>
    afterEach(async () => {
      beforeCleanup();
      for (const stop of subscriptions) {
        stop();
      }
      subscriptions.clear();
      vi.restoreAllMocks();
      await closeAurotroneAgentDatabasesAsync();
      await closeAurotroneStateDatabaseAsync();
      closeAurotroneAgentDatabasesForTest();
      closeAurotroneStateDatabaseForTest();
      cleanup();
    }),
  );
  function createFixture(
    env = { AUROTRONE_STATE_DIR: tempDirs.make("aurotrone-registration-commit-") },
  ) {
    const shared = openAurotroneStateDatabase({ env });
    const options = { agentId: "registration-commit", env };
    const target = { ...options, path: resolveAurotroneAgentSqlitePath(options) };
    const admission = captureAurotroneStateDatabaseReadAdmission(shared.path);
    const receipt: AurotroneAgentDatabaseRegistrationCommit = {
      agentId: target.agentId,
      agentPath: target.path,
      stateDatabasePath: shared.path,
      stateDatabaseIdentity: admission.identity.key,
    };
    const registrations = () => registryListing.readRegisteredAgentDatabases({ env }, false);
    const capture = (
      overrides: Partial<
        Parameters<typeof registryListing.captureAurotroneAgentDatabaseRegistration>[0]
      > = {},
    ) =>
      registryListing.captureAurotroneAgentDatabaseRegistration({
        agentId: target.agentId,
        agentPath: target.path,
        admission,
        ...overrides,
      });
    const entries = [expect.objectContaining({ agentId: target.agentId, path: target.path })];
    return { env, shared, target, admission, receipt, registrations, capture, entries };
  }
  function observeStores(database: ReturnType<typeof openAurotroneStateDatabase>) {
    const trace: Array<{ kind: "commit" | "stores"; inTransaction: boolean }> = [];
    const facts: boolean[] = [];
    subscriptions.add(
      sessionChanges.subscribeFacts((change) => {
        if (isSessionStoreTopologyChange(change)) {
          facts.push(registryListing.isAurotroneAgentDatabaseRegistryChange(change));
        }
      }),
    );
    const stop = sessionChanges.subscribe((change) => {
      if (isSessionStoreTopologyChange(change)) {
        trace.push({ kind: "stores", inTransaction: database.db.isTransaction });
      }
    });
    subscriptions.add(stop);
    return { trace, stop, facts };
  }
  return { createFixture, observeStores };
}
