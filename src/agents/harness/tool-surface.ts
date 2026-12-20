export function agentHarnessBuildsAurotroneTools(harnessId: string): boolean {
  return harnessId === "codex" || harnessId === "copilot";
}

export function agentHarnessExposesAurotroneTools(harnessId: string): boolean {
  return harnessId === "aurotrone" || agentHarnessBuildsAurotroneTools(harnessId);
}
