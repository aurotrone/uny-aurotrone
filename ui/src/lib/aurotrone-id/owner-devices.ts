import {
  fingerprint,
  formatEd25519PublicKey,
  ROOT_EPOCH,
  signStatement,
  type Ed25519PublicKey,
  type SignedStatement,
} from "../../../../packages/aurotrone-id-protocol/src/index.ts";
import { loadOwnerDeviceSigner } from "./device-key.ts";
import type { AurotroneIdOwnerDevice, AurotroneIdPeopleLink } from "./types.ts";

class NotAnOwnerDeviceError extends Error {
  constructor() {
    super("This browser is not an owner device for this auro.");
  }
}

export async function thisOwnerDevice(
  link: AurotroneIdPeopleLink,
): Promise<AurotroneIdOwnerDevice | undefined> {
  const signer = link.auroId ? await loadOwnerDeviceSigner(link.auroId) : undefined;
  const devicePub = signer ? formatEd25519PublicKey(signer.publicKey) : undefined;
  return link.ownerDevices?.find((device) => device.devicePub === devicePub);
}

export function devicesApprovedBy(
  devices: readonly AurotroneIdOwnerDevice[],
  device: AurotroneIdOwnerDevice,
): AurotroneIdOwnerDevice[] {
  const removed = new Set([device.deviceFp]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const other of devices) {
      if (!removed.has(other.deviceFp) && removed.has(other.approvedBy)) {
        removed.add(other.deviceFp);
        grew = true;
      }
    }
  }
  return devices.filter(
    (other) => other.deviceFp !== device.deviceFp && removed.has(other.deviceFp),
  );
}

export function approverOf(
  devices: readonly AurotroneIdOwnerDevice[],
  device: AurotroneIdOwnerDevice,
): { kind: "kit" } | { kind: "device"; label: string } | { kind: "removed" } {
  if (device.approvedBy === "root") {
    return { kind: "kit" };
  }
  const approver = devices.find((other) => other.deviceFp === device.approvedBy);
  return approver ? { kind: "device", label: approver.label } : { kind: "removed" };
}

export async function signOwnerDeviceRevocation(
  link: AurotroneIdPeopleLink,
  target: AurotroneIdOwnerDevice,
): Promise<SignedStatement<"Revocation">> {
  const signer = link.auroId ? await loadOwnerDeviceSigner(link.auroId) : undefined;
  const ownPub = signer ? formatEd25519PublicKey(signer.publicKey) : undefined;
  const own = link.ownerDevices?.find((device) => device.devicePub === ownPub);
  if (!signer || !own || !link.auroId || link.seq === undefined) {
    throw new NotAnOwnerDeviceError();
  }
  return signStatement(
    "Revocation",
    {
      auro_id: link.auroId,
      seq: link.seq,
      // SAFETY: target comes from the Gateway's owner device list, which reports formatted keys.
      target_fp: await fingerprint(target.devicePub as Ed25519PublicKey),
      target_kind: "owner_device",
      reason: "revoked from the Control UI",
      root_epoch: ROOT_EPOCH,
      issued_at: Math.floor(Date.now() / 1000),
    },
    signer,
  );
}
