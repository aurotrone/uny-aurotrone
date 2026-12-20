import { openAurotroneStateDatabase } from "../../state/aurotrone-state-db.js";
import {
  findLiveRegistryWorktreeByOwnerInDatabase,
  getRegistryWorktreeInDatabase,
  listRegistryWorktreesInDatabase,
  worktreeReadOperations,
} from "./registry-read.kernel.js";
import type { ManagedWorktreeOwnerKind, ManagedWorktreeRecord } from "./types.js";

export function getRegistryWorktree(
  env: NodeJS.ProcessEnv,
  id: string,
): ManagedWorktreeRecord | undefined {
  return getRegistryWorktreeInDatabase(openAurotroneStateDatabase({ env }).db, id);
}

export function findLiveRegistryWorktreeByOwner(
  env: NodeJS.ProcessEnv,
  ownerKind: ManagedWorktreeOwnerKind,
  ownerId: string,
): ManagedWorktreeRecord | undefined {
  return findLiveRegistryWorktreeByOwnerInDatabase(
    openAurotroneStateDatabase({ env }).db,
    ownerKind,
    ownerId,
  );
}

export function findLiveRegistryWorktreeByPath(
  env: NodeJS.ProcessEnv,
  worktreePath: string,
): ManagedWorktreeRecord | undefined {
  return worktreeReadOperations["worktrees.findLiveByPath"](
    { path: worktreePath },
    openAurotroneStateDatabase({ env }).db,
  ).value;
}

export function listRegistryWorktrees(env: NodeJS.ProcessEnv): ManagedWorktreeRecord[] {
  return listRegistryWorktreesInDatabase(openAurotroneStateDatabase({ env }).db);
}
