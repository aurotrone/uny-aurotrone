import { registerSecretValueForRedaction } from "../logging/secret-redaction-registry.js";
import { publishSecretStoreChange } from "../secrets/store/secret-store-changes.js";
import {
  deleteHiddenGitHubSecretInDatabase,
  readHiddenGitHubSecretInDatabase,
} from "../secrets/store/secret-store-hidden-github.kernel.js";
import { withExistingAurotroneStateDatabaseReadOnly } from "../state/aurotrone-state-db-readonly.js";
import { runAurotroneStateWriteTransaction } from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import {
  githubDeviceRecordName,
  githubOAuthRecordName,
  parseGitHubDeviceAuthorizationRecord,
} from "./github-oauth-records.js";

export function readGitHubDeviceAuthorizationRecordNative(requestId: string) {
  const name = githubDeviceRecordName(requestId);
  const raw = withExistingAurotroneStateDatabaseReadOnly(({ db }) =>
    readHiddenGitHubSecretInDatabase(db, name, Date.now()),
  );
  if (raw !== undefined) {
    registerSecretValueForRedaction(raw);
  }
  return parseGitHubDeviceAuthorizationRecord(raw, requestId);
}

function remove(name: string) {
  try {
    runAurotroneStateWriteTransaction(
      ({ db }) => deleteHiddenGitHubSecretInDatabase(db, name),
      undefined,
      { operationLabel: "secrets.store.delete-hidden-github" },
    );
  } finally {
    publishSecretStoreChange(resolveAurotroneStateSqlitePath(), [name]);
  }
}

export function deleteGitHubDeviceAuthorizationRecordNative(requestId: string): void {
  remove(githubDeviceRecordName(requestId));
}

export function deleteGitHubOAuthRecordNative(profileId: string): void {
  remove(githubOAuthRecordName(profileId));
}
