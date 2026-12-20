import { resolveStateDir } from "../config/paths.js";
import { getSessionActorStorageBinding } from "../config/sessions/session-actor-storage-binding.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { withMemorySessionRows } from "./session-row-projection-memory.js";
import type { Row } from "./session-row-projection-record.js";

export function withBoundIncognitoSessionRows<T>(
  cfg: AurotroneConfig,
  queries: readonly { key: string; agentId: string; storePath?: string }[],
  consume: (rows: ReadonlyMap<string, Row | undefined>) => T,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<T> {
  const env = { ...environment, AUROTRONE_STATE_DIR: resolveStateDir(environment) };
  return withMemorySessionRows(getSessionActorStorageBinding({}), cfg, queries, consume, env);
}
