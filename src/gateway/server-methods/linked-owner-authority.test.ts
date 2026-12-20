import { expectDefined } from "@aurotrone/normalization-core";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearRuntimeConfigSnapshot } from "../../config/runtime-snapshot.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { saveSkillLibrary } from "../../skills/library/service.js";
import { prepareUserProfileCatalog } from "../../state/user-profile-list.js";
import { setCanonicalUserProfileRole } from "../../state/user-profile-writes.js";
import { ensureProfileForEmail } from "../../state/user-profiles.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";
import {
  cleanupSessionStateForTest,
  useSessionStoreTempDirs,
} from "../../test-utils/session-state-cleanup.js";
import {
  setAurotroneIdTunnelPrincipalLookup,
  type AurotroneIdTunnelPrincipal,
} from "../aurotrone-id/tunnel-principal.js";
import { invalidateOperatorRolePolicy } from "../operator-role-policy.js";
import { prepareGatewayOperatorRunAuthority } from "../operator-run-authority.js";
import { createDirectChatContext } from "../server-chat.agent-events.test-helpers.js";
import { dispatchProfile } from "../server/client-fixtures.test-support.js";
import type { GatewayWsClient } from "../server/ws-types.js";
import { prepareSkillLibrarySessionCreation } from "../skill-library-session.js";

const temps = useSessionStoreTempDirs(afterAll, "linked-owner-library-");
const OWNER: AurotroneIdTunnelPrincipal = { kind: "owner", peerKey: `iroh:${"3c".repeat(32)}` };
const cfg: AurotroneConfig = {
  gateway: {
    roles: {
      default: "talker",
      definitions: {
        talker: { scopes: ["operator.talk"], agents: [], sessions: { others: "none" } },
      },
    },
  },
};
let stateDir: string | undefined;

beforeEach(() => {
  setAurotroneIdTunnelPrincipalLookup((peerKey) => (peerKey === OWNER.peerKey ? OWNER : undefined));
});

afterEach(async () => {
  setAurotroneIdTunnelPrincipalLookup(undefined);
  if (stateDir) {
    await cleanupSessionStateForTest({ stateDir });
    stateDir = undefined;
  }
  clearRuntimeConfigSnapshot();
  vi.unstubAllEnvs();
});

it("seeds a linked owner's new session with the person's library skills", async () => {
  stateDir = temps.make();
  vi.stubEnv("AUROTRONE_STATE_DIR", stateDir);
  const person = ensureProfileForEmail("linked-owner-skills@example.test");
  using _ = { [Symbol.dispose]: (await prepareUserProfileCatalog()).release };
  const saved = await saveSkillLibrary(
    {
      profileId: person.id,
      scopes: ["operator.read", "operator.write"],
      getConfig: () => ({}),
      assertCurrent: () => {},
    },
    {
      slug: "owner-procedure",
      content: "---\nname: owner-procedure\ndescription: Owner procedure\n---\n# Steps\n",
      expectedRevision: null,
    },
  );
  const socket = (principal?: AurotroneIdTunnelPrincipal) =>
    ({
      connId: "c1",
      connect: { role: "operator", scopes: ["operator.admin"] },
      authenticatedUserProfile: { profileId: person.id },
      internal: principal ? { aurotroneIdPrincipal: principal } : {},
    }) as unknown as Parameters<typeof prepareSkillLibrarySessionCreation>[0];
  const seeded = async (principal?: AurotroneIdTunnelPrincipal) =>
    (await prepareSkillLibrarySessionCreation(socket(principal), cfg, { via: "create" } as never))
      .skillLibrarySelections ?? [];
  expect((await seeded(OWNER)).map((pin) => pin.skillId)).toEqual([saved.entry.skillId]);
  expect(await seeded()).toEqual([]);
});

it("keeps a linked owner's accepted work when the person's stored role changes", () =>
  withAurotroneTestState({ scenario: "minimal" }, async () => {
    const person = ensureProfileForEmail("linked-owner-run@example.test");
    const runConfig: AurotroneConfig = {
      gateway: {
        roles: {
          default: "admin",
          definitions: {
            ...cfg.gateway?.roles?.definitions,
            admin: { scopes: ["operator.admin"], agents: "*", sessions: { others: "none" } },
          },
        },
      },
    };
    const context = createDirectChatContext({
      getRuntimeConfig: () => runConfig,
      getCommittedRuntimeConfig: () => runConfig,
    });
    const capture = async (principal?: AurotroneIdTunnelPrincipal) =>
      expectDefined(
        await prepareGatewayOperatorRunAuthority({
          client: {
            connId: `run-${principal?.kind ?? "person"}`,
            connectionSignal: new AbortController().signal,
            connect: {
              minProtocol: 1,
              maxProtocol: 1,
              client: {
                id: "aurotrone-control-ui",
                version: "dev",
                platform: "test",
                mode: "webchat",
              },
              role: "operator",
              scopes: ["operator.admin"],
            },
            authenticatedUserProfile: dispatchProfile(person.id),
            internal: {
              authenticatedOperator: true,
              operatorRoleActor: principal
                ? { kind: "system" }
                : { kind: "operator", profileId: person.id },
              ...(principal ? { aurotroneIdPrincipal: principal } : {}),
            },
          } as unknown as GatewayWsClient,
          context,
        }),
        "captured run authority",
      );
    const owner = await capture(OWNER);
    const personal = await capture();
    await setCanonicalUserProfileRole(person.id, "talker", {
      onCommitted: (id) => invalidateOperatorRolePolicy(id, { roleOnly: true }),
    });
    expect(owner.authority.signal?.aborted).not.toBe(true);
    expect(personal.authority.signal?.aborted).not.toBe(true);
    await expect(capture()).rejects.toThrow();
    const nextOwner = await capture(OWNER);
    expect(nextOwner.authority.profileId).toBe(person.id);
    nextOwner.release();
    invalidateOperatorRolePolicy(person.id);
    expect(owner.authority.signal?.aborted).not.toBe(true);
    owner.release();
    personal.release();
  }));
