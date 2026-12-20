import { withAurotroneAgentDatabaseReadOnly } from "../../state/aurotrone-agent-db-readonly.js";
import { openAurotroneAgentDatabase } from "../../state/aurotrone-agent-db.js";
import type { ExactSessionEntry, SessionAccessScope } from "./session-accessor.sqlite-contract.js";
import {
  readExactSessionEntryCandidatesWithDatabase,
  resolveSessionEntryWithDatabase,
  type SessionEntryCandidatesScope,
  type SessionEntryResolutionOptions,
} from "./session-accessor.sqlite-exact-read.js";
import type { SessionEntryReadScope } from "./session-accessor.types.js";
import type { InternalSessionEntry as SessionEntry } from "./types.js";

const withAdmittedSessionEntryDatabase: typeof withAurotroneAgentDatabaseReadOnly = (
  read,
  options,
) => ({ found: true, value: read(openAurotroneAgentDatabase(options)) });

export function loadSessionEntry(scope: SessionAccessScope): SessionEntry | undefined {
  return resolveSessionEntry(scope).existing;
}

export function resolveSessionEntry(
  scope: SessionAccessScope,
  options: SessionEntryResolutionOptions = {},
) {
  return resolveSessionEntryWithDatabase(
    scope,
    options,
    options.readOnly ? withAurotroneAgentDatabaseReadOnly : withAdmittedSessionEntryDatabase,
  );
}

export function loadExactSessionEntry(scope: SessionEntryReadScope): ExactSessionEntry | undefined {
  return loadExactSessionEntryCandidates({
    ...scope,
    sessionKeys: [scope.sessionKey],
    readOnly: false,
  })[0];
}

export function loadExactSessionEntryCandidates(
  scope: SessionEntryCandidatesScope,
): ExactSessionEntry[] {
  return readExactSessionEntryCandidatesWithDatabase(
    scope,
    scope.readOnly ? withAurotroneAgentDatabaseReadOnly : withAdmittedSessionEntryDatabase,
  );
}
