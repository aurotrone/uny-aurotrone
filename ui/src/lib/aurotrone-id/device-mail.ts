import {
  bytesToBase64url,
  DEVICE_MAIL_REQUEST_TIMEOUT_MS,
  deviceMailRoute,
  formatEd25519PublicKey,
  formatIrohEndpointKey,
  peerKeyProofInput,
  signDiscoveryRequest,
  type DeviceMailOperation,
  type SignedStatement,
  type StatementSigner,
} from "../../../../packages/aurotrone-id-protocol/src/index.ts";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { openAuroIdAccount } from "./account.ts";
import { loadMailboxPeerSigner, loadOwnerDeviceSigner } from "./device-key.ts";
import type { AurotroneIdPeopleLink } from "./types.ts";

type OwnerApprovalContext = {
  link: AurotroneIdPeopleLink;
  binding: SignedStatement<"ServerBinding">;
};

export function readOwnerApprovalContext(client: GatewayBrowserClient) {
  return client.request<OwnerApprovalContext>("aurotroneId.authority", {
    action: "device_mail",
    operation: "context",
  });
}

export async function createDeviceMail(
  currentClient: () => GatewayBrowserClient,
  signal: AbortSignal,
) {
  const context = await readOwnerApprovalContext(currentClient());
  const auroId = context.link.auroId;
  const signer = auroId ? await loadOwnerDeviceSigner(auroId) : undefined;
  const pub = signer ? formatEd25519PublicKey(signer.publicKey) : null;
  const own = context.link.ownerDevices?.find((device) => device.devicePub === pub);
  if (!auroId || !signer || !own?.cert.body.caps.includes("approve_device")) {
    throw new Error("This browser does not hold an active owner device key.");
  }
  const mail = signedDeviceMail(currentClient, auroId, signer, own.cert, signal);
  const account = openAuroIdAccount();
  if (!account) {
    throw new Error("Sign in with Aurotrone ID to approve another device.");
  }
  const peer = await loadMailboxPeerSigner(auroId);
  const ts = Math.floor(Date.now() / 1000);
  const parts = {
    account_id: account.sub,
    device_pub: own.cert.body.device_pub,
    peer_key: formatIrohEndpointKey(peer.publicKey),
    ts,
  };
  const proof = bytesToBase64url(await peer.sign(peerKeyProofInput(parts)));
  await mail.call("bind", {
    ...parts,
    account_id: undefined,
    label: own.label,
    peer_key_proof: proof,
  });
  return { ...mail, signer, own: own.cert, context, auroId };
}

function signedDeviceMail(
  currentClient: () => GatewayBrowserClient,
  auroId: string,
  signer: StatementSigner,
  certificate: SignedStatement<"OwnerDeviceCert">,
  signal: AbortSignal,
) {
  return {
    async call<T>(operation: DeviceMailOperation, payload?: unknown, after = "0"): Promise<T> {
      signal.throwIfAborted();
      const account = openAuroIdAccount();
      if (!account) {
        throw new Error("Aurotrone ID sign-in expired. Sign in again to continue.");
      }
      const route = deviceMailRoute(operation, auroId, after);
      const body = payload === undefined ? "" : JSON.stringify(payload);
      const signature = await signDiscoveryRequest(
        { ...route, body: new TextEncoder().encode(body), ts: Math.floor(Date.now() / 1000) },
        signer,
      );
      signal.throwIfAborted();
      const response = await currentClient().request<{ status: number; body: string }>(
        "aurotroneId.authority",
        {
          action: "device_mail",
          operation,
          body,
          after,
          signature,
          idToken: account.idToken,
          certificate,
        },
        { timeoutMs: DEVICE_MAIL_REQUEST_TIMEOUT_MS, signal },
      );
      signal.throwIfAborted();
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`Owner-device mail failed (HTTP ${response.status}).`);
      }
      // SAFETY: T is the Discovery mailbox response shape for this operation.
      return (response.body ? JSON.parse(response.body) : undefined) as T;
    },
  };
}

export type DeviceMail = Awaited<ReturnType<typeof createDeviceMail>>;
