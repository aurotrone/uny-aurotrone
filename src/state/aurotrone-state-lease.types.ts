export type AurotroneStateLeaseIdentity = { scope: string; key: string; owner: string };
export type AurotroneStateLeaseAcquisition =
  | { kind: "acquired"; expiresAt: number }
  | { kind: "held"; holder: { owner: string; epoch: number; expiresAt: number | null } };
