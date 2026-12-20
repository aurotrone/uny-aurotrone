import {
  formatEd25519PublicKey,
  signStatement,
  type MembershipTarget,
  type SignedStatement,
  type StatementBodies,
  type StatementType,
} from "../../../../packages/aurotrone-id-protocol/src/index.ts";
import { loadOwnerDeviceSigner } from "../../lib/aurotrone-id/device-key.ts";
import type { Link, OwnerDevice } from "./types.ts";

export async function thisOwnerDevice(link: Link): Promise<OwnerDevice | undefined> {
  const signer = link.auroId ? await loadOwnerDeviceSigner(link.auroId) : undefined;
  const devicePub = signer ? formatEd25519PublicKey(signer.publicKey) : undefined;
  return link.ownerDevices?.find((device) => device.devicePub === devicePub);
}

export async function signAsOwner<T extends StatementType>(
  link: Link,
  type: T,
  body: StatementBodies[T],
): Promise<SignedStatement<T>> {
  const signer = link.auroId ? await loadOwnerDeviceSigner(link.auroId) : undefined;
  const devicePub = signer ? formatEd25519PublicKey(signer.publicKey) : undefined;
  const own = link.ownerDevices?.find((device) => device.devicePub === devicePub);
  if (!signer || !own) {
    throw Object.assign(
      new Error("This browser cannot manage access to this auro. Use an approved owner browser."),
      { code: "no_owner_key" },
    );
  }
  return signStatement(type, body, signer);
}

export function signMembershipChange(link: Link, target: MembershipTarget) {
  return signAsOwner(link, "MembershipChange", {
    auro_id: link.auroId ?? "",
    seq: (link.seq ?? 0) + 1,
    target,
    issued_at: Math.floor(Date.now() / 1000),
  });
}
