import {
  withArtifactPreservingStateReads,
  withAurotroneStateDatabaseReadSnapshot,
} from "./aurotrone-state-db-readonly.js";

export function withArtifactPreservingStateSnapshot<T>(
  signal: AbortSignal,
  operation: () => Promise<T>,
): Promise<T> {
  return withArtifactPreservingStateReads(() =>
    withAurotroneStateDatabaseReadSnapshot(operation, { lazy: true, signal, preferLiveOwner: true }),
  );
}
