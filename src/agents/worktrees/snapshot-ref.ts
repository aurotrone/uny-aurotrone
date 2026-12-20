export function worktreeSnapshotBase(ref: string, commit: string): string {
  return ref.startsWith("refs/aurotrone/snapshots/clean-v1/") ? commit : `${commit}^`;
}
