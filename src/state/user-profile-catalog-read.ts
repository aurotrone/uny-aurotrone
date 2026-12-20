import { getAurotroneDatabaseMaintenanceScope } from "./aurotrone-state-db-async-lifecycle.js";
import {
  executeExistingAurotroneStateRead,
  getActiveAurotroneStateDatabaseReadSnapshot,
} from "./aurotrone-state-db-readonly.js";
import { getExistingAurotroneStateSchemaPath } from "./aurotrone-state-db-schema-policy.js";
import type { AurotroneStateDatabaseOptions } from "./aurotrone-state-db.js";

const pendingReads = new Map<
  string,
  ReturnType<typeof executeExistingAurotroneStateRead<{ type: "userProfiles.catalog" }>>
>();

export function readUserProfileCatalogSnapshot(
  options: AurotroneStateDatabaseOptions,
  revision: { identityKey: string; profileRevision: number; bindingRevision: number },
) {
  const key =
    options.env ||
    options.database ||
    getAurotroneDatabaseMaintenanceScope() ||
    getExistingAurotroneStateSchemaPath() ||
    getActiveAurotroneStateDatabaseReadSnapshot(options)
      ? undefined
      : JSON.stringify([revision.identityKey, revision.profileRevision, revision.bindingRevision]);
  let pending = key && pendingReads.get(key);
  if (!pending) {
    pending = executeExistingAurotroneStateRead(
      options,
      { type: "userProfiles.catalog" },
      { current: true },
    ).finally(() => {
      if (key) {
        pendingReads.delete(key);
      }
    });
    if (key) {
      pendingReads.set(key, pending);
    }
  }
  return pending;
}
