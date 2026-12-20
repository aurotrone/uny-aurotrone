import { backupGitCreateCommand } from "../commands/backup-git.js";
import { defaultRuntime } from "../runtime.js";
import { closeAurotroneAgentDatabasesAsync } from "../state/aurotrone-agent-db.js";
import { closeAurotroneStateDatabaseAsync } from "../state/aurotrone-state-db.js";

try {
  const agentId = process.argv[3];
  await backupGitCreateCommand(defaultRuntime, {
    repository: process.argv[2],
    ...(agentId ? { agents: [agentId] } : { all: true }),
    json: true,
  });
} finally {
  await closeAurotroneAgentDatabasesAsync();
  await closeAurotroneStateDatabaseAsync();
}
