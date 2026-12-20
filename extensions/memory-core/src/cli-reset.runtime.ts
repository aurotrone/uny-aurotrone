import fs from "node:fs";
import { resolveAgentConfig } from "aurotrone/plugin-sdk/agent-scope-runtime";
import {
  resolveAgentWorkspaceDir,
  resolveUserPath,
} from "aurotrone/plugin-sdk/memory-core-host-engine-foundation";
import { getDatabaseEngineSelection } from "aurotrone/plugin-sdk/memory-core-host-engine-storage";
import { defaultRuntime } from "aurotrone/plugin-sdk/memory-core-host-runtime-cli";
import { captureRuntimeConfigAsyncReader } from "aurotrone/plugin-sdk/runtime-config-snapshot";
import { createClackPrompter } from "aurotrone/plugin-sdk/setup-runtime";
import {
  assertAurotroneAgentDatabaseForMaintenance,
  resolveAurotroneAgentSqlitePath,
} from "aurotrone/plugin-sdk/sqlite-runtime";
import { terminalText } from "aurotrone/plugin-sdk/terminal-safe-text";
import { resolveForeignMemorySlotOwner } from "./cli-memory-slot.js";
import { emitMemoryCoreSidecarNotice, resolveMemoryAgentIds } from "./cli-runtime-common.js";
import type { MemoryResetCommandOptions } from "./cli.types.js";
import {
  closeMemoryDatabase,
  openMemoryDatabaseAtPath,
  resetMemoryDatabase,
  resetPostgresMemoryDatabase,
} from "./memory/manager-db.js";

export async function runMemoryReset(opts: MemoryResetCommandOptions): Promise<void> {
  const cfg = await captureRuntimeConfigAsyncReader({ skipPluginValidation: true })();
  const agentIds = resolveMemoryAgentIds(cfg, opts.agent);
  const slotOwner = resolveForeignMemorySlotOwner(cfg);
  if (slotOwner) {
    emitMemoryCoreSidecarNotice(slotOwner);
  }
  if (!opts.yes) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error(
        "Memory reset requires confirmation. Re-run with --yes in non-interactive mode.",
      );
    }
    const confirmed = await createClackPrompter().confirm({
      message: terminalText`Reset the derived memory index and embedding cache for ${agentIds.join(", ")}? Sessions and memory files will be preserved.`,
      initialValue: false,
    });
    if (!confirmed) {
      defaultRuntime.log("Memory reset cancelled.");
      return;
    }
  }
  for (const agentId of agentIds) {
    const dbPath = resolveAurotroneAgentSqlitePath({ agentId });
    if (getDatabaseEngineSelection()?.effectiveEngines.agent === "postgres") {
      const changed = await resetPostgresMemoryDatabase({
        agentId,
        dbPath,
        workspaceDir: resolveAgentWorkspaceDir(cfg, agentId),
      });
      defaultRuntime.log(
        changed
          ? terminalText`Memory index reset (${agentId}). Sessions preserved. Rebuild with: aurotrone memory index --agent ${agentId}`
          : terminalText`No memory index to reset (${agentId}).`,
      );
      continue;
    }
    if (!fs.existsSync(dbPath)) {
      defaultRuntime.log(terminalText`No memory index to reset (${agentId}).`);
      continue;
    }
    const workspaceDir = resolveAgentWorkspaceDir(cfg, agentId);
    const extensionPath =
      resolveAgentConfig(cfg, agentId)?.memory?.search?.store?.vector?.extensionPath ??
      cfg.memory?.search?.store?.vector?.extensionPath;
    const db = openMemoryDatabaseAtPath(dbPath, true);
    try {
      assertAurotroneAgentDatabaseForMaintenance(db, { agentId, pathname: dbPath });
      const changed = await resetMemoryDatabase({
        targetDb: db,
        dbPath,
        workspaceDir,
        vectorExtensionPath: extensionPath ? resolveUserPath(extensionPath) : undefined,
      });
      defaultRuntime.log(
        changed
          ? terminalText`Memory index reset (${agentId}). Sessions preserved. Rebuild with: aurotrone memory index --agent ${agentId}`
          : terminalText`No memory index to reset (${agentId}).`,
      );
      defaultRuntime.log(
        terminalText`Reset does not shrink the database file. To reclaim space, back up data and stop the Gateway and other writers, then run: aurotrone doctor --session-sqlite compact --session-sqlite-agent ${agentId}`,
      );
    } finally {
      closeMemoryDatabase(db);
    }
  }
}
