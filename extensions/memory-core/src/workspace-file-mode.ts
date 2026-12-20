import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";

type AgentDefaults = NonNullable<NonNullable<AurotroneConfig["agents"]>["defaults"]>;
export type WorkspaceFileMode = AgentDefaults["workspaceFileMode"];

export function resolveWorkspaceCreationMode(configured: WorkspaceFileMode): number {
  return configured === undefined
    ? 0o600
    : Number.parseInt(configured, 8) & ~process.umask() & 0o666;
}
