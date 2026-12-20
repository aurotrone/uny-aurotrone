export function isAurotroneIdEnabled(config: { enabled?: boolean } | undefined): boolean {
  return config?.enabled === true;
}
