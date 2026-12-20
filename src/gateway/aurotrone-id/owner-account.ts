let resolver: (() => string | undefined) | undefined;

export function setAurotroneIdOwnerAccountResolver(next: (() => string | undefined) | undefined) {
  resolver = next;
}

export function resolveAurotroneIdOwnerAccount(): string | undefined {
  return resolver?.();
}

export async function resolveAurotroneIdOwnerProfile(): Promise<{
  profileId: string;
  updatedAt: number;
} | null> {
  const accountId = resolveAurotroneIdOwnerAccount();
  if (!accountId) {
    return null;
  }
  const { readAurotroneIdLinkedProfile } = await import("../../state/user-profile-aurotrone-id.js");
  return await readAurotroneIdLinkedProfile(accountId);
}
