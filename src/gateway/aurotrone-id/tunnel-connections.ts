type TunnelConnection = { peerKey: string; closed: AbortSignal };

export type RunOwnerConnections = () => ReadonlySet<string>;

const connections = new Map<string, TunnelConnection>();
let runOwners: RunOwnerConnections | undefined;

function prune(): void {
  if (!runOwners) {
    return;
  }
  let owners: ReadonlySet<string> | undefined;
  for (const [connId, entry] of connections) {
    if (!entry.closed.aborted) {
      continue;
    }
    owners ??= runOwners();
    if (!owners.has(connId)) {
      connections.delete(connId);
    }
  }
}

export function setAurotroneIdRunOwnerConnections(next: RunOwnerConnections | undefined): void {
  runOwners = next;
}

export function recordAurotroneIdTunnelConnection(
  connId: string,
  peerKey: string,
  closed: AbortSignal,
): void {
  prune();
  connections.set(connId, { peerKey, closed });
}

export function aurotroneIdTunnelConnectionsOf(peerKeys: readonly string[]): string[] {
  prune();
  const ids: string[] = [];
  for (const [connId, entry] of connections) {
    if (peerKeys.includes(entry.peerKey)) {
      ids.push(connId);
    }
  }
  return ids;
}

export function resetAurotroneIdTunnelConnectionsForTest(): void {
  connections.clear();
  runOwners = undefined;
}
