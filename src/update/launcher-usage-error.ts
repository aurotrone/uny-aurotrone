export function reportLauncherUsageError(exitCode: number): void {
  if (exitCode !== 0 && process.env.AUROTRONE_LAUNCHER_IPC === "1" && process.connected) {
    process.send?.({ type: "aurotrone.usage-error", exitCode }, () => {});
  }
}
