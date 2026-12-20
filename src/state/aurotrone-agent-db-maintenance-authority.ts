import { AsyncLocalStorage } from "node:async_hooks";
import type { AurotroneStateLeaseContext } from "./aurotrone-state-lease-context.js";

export const agentDatabaseMaintenanceAuthority = new AsyncLocalStorage<{
  authority: AurotroneStateLeaseContext;
  databasePath: string;
  assertScopeCurrent?: () => void;
}>();

export class AgentDatabaseMaintenanceRequiredError extends Error {
  override name = "AgentDatabaseMaintenanceRequiredError";
}

export function assertAgentDatabaseMaintenanceAuthority(
  expected?: AurotroneStateLeaseContext,
): void {
  const authority = agentDatabaseMaintenanceAuthority.getStore()?.authority;
  if (!authority || (expected && authority !== expected)) {
    const ErrorType = authority ? Error : AgentDatabaseMaintenanceRequiredError;
    throw new ErrorType(
      "Agent database migration requires stopped-writer maintenance; stop active agents and run aurotrone doctor --fix.",
    );
  }
  authority.assertOwned();
  agentDatabaseMaintenanceAuthority.getStore()?.assertScopeCurrent?.();
}
