import { on, once } from "node:events";
import type { Server } from "node:http";
import path from "node:path";
import { assert, expect } from "vitest";
import { WebSocket } from "ws";
import {
  formatIrohEndpointKey,
  INGRESS_HEADERS,
} from "../../packages/aurotrone-id-protocol/src/index.js";
import { upsertSessionEntryCore } from "../config/sessions/session-accessor.js";
import {
  ensureCanonicalUserProfileForAurotroneIdIdentity,
  setCanonicalUserProfileRole,
} from "../state/user-profile-writes.js";
import type { AurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { readStoredAuro, writeStoredAuro } from "./aurotrone-id/auro-store.js";
import { setDeviceTokenBindingOwner } from "./aurotrone-id/device-token-binding.js";
import { startAurotroneIdIngressListener } from "./aurotrone-id/ingress-listener.js";
import { linkedAuro } from "./aurotrone-id/aurotrone-id.test-support.js";
import { createAurotroneIdRemovalEffects } from "./aurotrone-id/removal-effects.js";
import { createAurotroneIdService } from "./aurotrone-id/service.js";
import {
  setAurotroneIdTunnelPrincipalLookup,
  setAurotroneIdTunnelPrincipalResolver,
} from "./aurotrone-id/tunnel-principal.js";
import { invalidateOperatorRolePolicy } from "./operator-role-policy.js";
import type { Peer, IngressFrame } from "./remote-control-ui-ingress.integration.test-support.js";
import type { GatewayRequestContext } from "./server-methods/types.js";
import type { GatewayClientRegistry } from "./server/client-registry.js";

export async function createIdRelayMember(params: {
  state: AurotroneTestState;
  clients: GatewayClientRegistry;
  context: GatewayRequestContext;
  gatewayServer: () => Server;
  origin: string;
}) {
  const accountId = "relay-member";
  const peerKey = formatIrohEndpointKey(new Uint8Array(32).fill(187));
  const profile = await ensureCanonicalUserProfileForAurotroneIdIdentity({ accountId });
  await setCanonicalUserProfileRole(profile.id, "admin", {
    onCommitted: invalidateOperatorRolePolicy,
  });
  await upsertSessionEntryCore(
    { agentId: "main", sessionKey: `agent:main:ingress-${profile.id}` },
    {
      sessionId: `ingress-${profile.id}`,
      updatedAt: Date.now(),
      createdActor: { type: "human", source: "profile", id: profile.id },
      visibility: "draft",
    },
  );
  const auro = await linkedAuro({ read: readStoredAuro, write: writeStoredAuro });
  expect(
    await auro.authority.submit(
      await auro.sign({
        op: "add",
        account_id: accountId,
        role: "operator",
        peer_keys: [peerKey],
        invite_id: null,
      }),
      "tunnel",
    ),
  ).toMatchObject({ ok: true });
  setDeviceTokenBindingOwner({
    lookup: (id, role) => auro.authority.tokenBinding(id, role),
    record: (id, role, key) => auro.authority.bindToken(id, role, key),
    forget: (tokens) => auro.authority.unbindTokens(tokens),
    reportMismatch() {},
  });
  setAurotroneIdTunnelPrincipalResolver((key) => auro.authority.resolvePeer(key));
  setAurotroneIdTunnelPrincipalLookup(
    (key) => auro.authority.currentPeer(key),
    async () => {
      await auro.authority.load();
    },
  );
  const service = createAurotroneIdService({
    getConfig: () => ({ enabled: true }),
    getStateDir: () => params.state.stateDir,
    getGatewayServer: params.gatewayServer,
    createAuthority: async () => auro.authority,
    log: { info() {}, warn() {} },
  });
  service.bindEffects(async () =>
    createAurotroneIdRemovalEffects({
      clients: () => params.clients,
      context: () => params.context,
      log: { warn() {} },
    }),
  );
  const tunnel = await startAurotroneIdIngressListener({
    socketPath: path.join(params.state.stateDir, "relay-id", "ingress.sock"),
    gatewayServer: params.gatewayServer,
    log: { warn() {} },
  });
  let socket: WebSocket | undefined;
  return {
    profileId: profile.id,
    async open(): Promise<Peer> {
      socket = new WebSocket(`ws+unix:${tunnel.socketPath}:/auro`, {
        origin: params.origin,
        headers: {
          [INGRESS_HEADERS.proxyToken]: tunnel.proxyToken,
          [INGRESS_HEADERS.peerKey]: peerKey,
        },
      });
      const active = socket;
      const messages = on(active, "message");
      await once(active, "open");
      return {
        send: (frame) =>
          new Promise<void>((resolve, reject) => {
            active.send(JSON.stringify(frame), (error) => (error ? reject(error) : resolve()));
          }),
        read: async () => {
          const frame = await messages.next();
          assert(!frame.done, "ID socket closed before its response");
          return JSON.parse(String(frame.value[0])) as IngressFrame;
        },
        close: async () => {
          active.close();
          await messages.return?.();
        },
      };
    },
    async remove() {
      assert(socket, "Missing admitted ID socket");
      const closed = once(socket, "close");
      expect(
        await service.submitStatement(
          "tunnel",
          await auro.sign({
            op: "remove",
            account_id: accountId,
          }),
        ),
      ).toMatchObject({ ok: true });
      await closed;
      expect((await readStoredAuro())?.authority?.members).not.toHaveProperty(accountId);
    },
    async close() {
      socket?.terminate();
      await service.stop();
      setDeviceTokenBindingOwner(undefined);
      setAurotroneIdTunnelPrincipalResolver(undefined);
      setAurotroneIdTunnelPrincipalLookup(undefined);
      await tunnel.close();
    },
  };
}
