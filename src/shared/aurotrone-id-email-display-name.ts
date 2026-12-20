export function openAuroIdEmailDisplayName(email: string | null | undefined): string | null {
  return email?.trim().split("@", 1)[0]?.trim() || null;
}
