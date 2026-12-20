import type { StoredAuro } from "./auro-store.js";

export type AurotroneIdAuroOriginResolver = () => string | undefined;

let resolver: AurotroneIdAuroOriginResolver | undefined;
let linkResolver: AurotroneIdAuroOriginResolver | undefined;

export function setAurotroneIdLinkOriginResolver(next: AurotroneIdAuroOriginResolver | undefined) {
  linkResolver = next;
}

export function setAurotroneIdAuroOriginResolver(
  next: AurotroneIdAuroOriginResolver | undefined,
): void {
  resolver = next;
}

export function auroOriginOfRecord(
  record:
    | (Pick<StoredAuro, "authority" | "client_trust"> & {
        binding: { body: { hostname: string } } | null;
      })
    | undefined,
): string | undefined {
  const trust = record?.client_trust;
  if (trust) {
    const binding = trust.publicBinding;
    const accepted = trust.delivery?.accepted;
    return !record?.authority &&
      !record?.binding &&
      binding &&
      accepted &&
      !trust.pendingReset &&
      !trust.delivery?.pending &&
      accepted.checkpoint.membershipRevision === trust.revision &&
      accepted.checkpoint.bindingDigest === trust.binding.bindingDigest &&
      accepted.route.bindingDigest === trust.binding.bindingDigest
      ? `https://${binding.hostname}`
      : undefined;
  }
  const hostname = record?.authority ? record.binding?.body.hostname : undefined;
  return hostname ? `https://${hostname}` : undefined;
}

function normalizedOrigin(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  try {
    const origin = new URL(value.trim()).origin;
    return origin === "null" ? undefined : origin.toLowerCase();
  } catch {
    return undefined;
  }
}

export function resolveAurotroneIdAuroOrigin(): string | undefined {
  return normalizedOrigin(resolver?.());
}

export function resolveAurotroneIdLinkOrigin(): string | undefined {
  return normalizedOrigin(linkResolver?.());
}

export function isAurotroneIdAuroOrigin(origin: string | undefined): boolean {
  const auro = resolveAurotroneIdAuroOrigin();
  return auro !== undefined && normalizedOrigin(origin) === auro;
}
