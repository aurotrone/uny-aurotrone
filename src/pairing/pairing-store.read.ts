import { executeExistingAurotroneStateRead } from "../state/aurotrone-state-db-readonly.js";
import { captureAurotroneStateReadWorkerContext } from "../state/aurotrone-state-worker-context.js";
import { resolveAllowFromAccountId, safeChannelKey } from "./pairing-store-keys.js";
import type { PairingChannel } from "./pairing-store.types.js";

export async function readChannelAllowFromStore(
  channel: PairingChannel,
  env: NodeJS.ProcessEnv = process.env,
  accountId?: string,
): Promise<string[]> {
  const resolvedAccountId = resolveAllowFromAccountId(accountId);
  const channelKey = safeChannelKey(channel);
  const context = captureAurotroneStateReadWorkerContext({ env });
  const result = await executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    { type: "pairing.allowFrom", input: { channel: channelKey, accountId: resolvedAccountId } },
    { context, current: true },
  );
  if (result === undefined) {
    const allowFrom: Record<string, string[]> = {};
    return (allowFrom[resolvedAccountId] ?? []).slice();
  }
  return result.entries;
}
