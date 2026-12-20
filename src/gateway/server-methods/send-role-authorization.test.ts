import { afterEach, expect, it } from "vitest";
import {
  clearRuntimeConfigSnapshot,
  setRuntimeConfigSnapshot,
} from "../../config/runtime-snapshot.js";
import type { GatewayOperatorRoleDefinition } from "../../config/types.gateway.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { linkAurotroneIdUserProfile } from "../../state/user-profile-aurotrone-id.worker.js";
import { setUserProfileRole } from "../../state/user-profile-writes.worker.js";
import { ensureProfileForEmail } from "../../state/user-profiles.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";
import {
  type AurotroneIdTunnelPrincipal,
  setAurotroneIdTunnelPrincipalLookup,
  setAurotroneIdMemberAccountLookup,
} from "../aurotrone-id/tunnel-principal.js";
import { gatewayConnect, gatewayProfile } from "../server/client-fixtures.test-support.js";
import { authorizeMessageActionSendAgent } from "./send-role-authorization.js";

afterEach(() => {
  setAurotroneIdTunnelPrincipalLookup(undefined);
  setAurotroneIdMemberAccountLookup(undefined);
  clearRuntimeConfigSnapshot();
});

it.each([undefined, "operator"])(
  "enforces the canonical profile agent ceiling with named-role default %s",
  async (defaultRole) => {
    await withAurotroneTestState({ scenario: "minimal", prepareProfileCatalog: true }, async () => {
      const profile = ensureProfileForEmail("send-member@example.test");
      setUserProfileRole(profile.id, "operator");
      linkAurotroneIdUserProfile({ profileId: profile.id, accountId: "member", email: null }, {});
      setAurotroneIdMemberAccountLookup((accountId) => accountId === "member");
      const role: GatewayOperatorRoleDefinition = {
        scopes: ["operator.write"],
        agents: [],
        sessions: { others: "none" },
      };
      const cfg: AurotroneConfig = {
        gateway: {
          aurotroneId: { enabled: true },
          roles: {
            default: defaultRole,
            definitions: { operator: role },
          },
        },
      };
      const principal: AurotroneIdTunnelPrincipal = {
        kind: "member",
        peerKey: "iroh:member",
        accountId: "member",
        role: "untrusted-membership-label",
      };
      setRuntimeConfigSnapshot(cfg);
      setAurotroneIdTunnelPrincipalLookup(() => principal);
      const client = {
        connect: gatewayConnect(["operator.write"]),
        authenticatedUserProfile: gatewayProfile(profile.id),
        internal: { aurotroneIdPrincipal: principal },
      };
      for (const agentId of [undefined, "main"]) {
        expect(authorizeMessageActionSendAgent({ cfg, client, agentId })).toMatchObject({
          code: "FORBIDDEN",
        });
      }
      role.agents = ["main"];
      expect(authorizeMessageActionSendAgent({ cfg, client, agentId: "main" })).toBeUndefined();
    });
  },
);

it.each(["local", "owner", "member"] as const)(
  "keeps unrestricted %s sends independent of implicit agent selection",
  async (kind) => {
    await withAurotroneTestState({ scenario: "minimal", prepareProfileCatalog: true }, async () => {
      const profile = ensureProfileForEmail("send-unrestricted@example.test");
      setUserProfileRole(profile.id, "operator");
      const cfg: AurotroneConfig = {
        agents: { entries: { first: {}, second: {} } },
        gateway: {
          roles: {
            default: "operator",
            definitions: {
              operator: { scopes: ["operator.write"], agents: "*", sessions: { others: "none" } },
            },
          },
        },
      };
      setRuntimeConfigSnapshot(cfg);
      const principal: AurotroneIdTunnelPrincipal =
        kind === "member"
          ? { kind, peerKey: "iroh:member", accountId: "member", role: "operator" }
          : { kind: "owner", peerKey: "iroh:owner" };
      setAurotroneIdTunnelPrincipalLookup(() => principal);
      const client = {
        connect: gatewayConnect(["operator.write"]),
        authenticatedUserProfile: gatewayProfile(profile.id),
        ...(kind === "local" ? {} : { internal: { aurotroneIdPrincipal: principal } }),
      };
      expect(authorizeMessageActionSendAgent({ cfg, client })).toBeUndefined();
    });
  },
);
