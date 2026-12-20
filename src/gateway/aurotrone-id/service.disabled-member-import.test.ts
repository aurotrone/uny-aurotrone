import path from "node:path";
import { expect, it, vi } from "vitest";
import { createEnteredGate } from "../../agents/entered-gate.test-support.js";
import { setRuntimeConfigSnapshot } from "../../config/runtime-snapshot.js";
import { replaceSessionEntry } from "../../config/sessions/session-accessor.js";
import { readSessionEntryReadOnlyInWorker } from "../../config/sessions/session-entry-read-runtime.js";
import * as profileAuthority from "../../state/user-channel-identity-operations.js";
import {
  ensureCanonicalUserProfileForAurotroneIdIdentity,
  setCanonicalUserProfileRole,
} from "../../state/user-profile-writes.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";
import { readStoredAuro, writeStoredAuro } from "./auro-store.js";
import {
  checkDeviceTokenPeer,
  setDeviceTokenBindingOwner,
  setDeviceTokenBindingsLoading,
} from "./device-token-binding.js";
import { withMissingMemberRolePresets } from "./member-role-presets.js";
import {
  legacyMemberSnapshot,
  memberRoleImport,
} from "./member-source-role-import.test-support.js";
import { linkedAuro } from "./aurotrone-id.test-support.js";
import { createAurotroneIdService } from "./service.js";

it.each(["startup", "profile preparation"])(
  "ID disabled during %s hydrates token bindings without importing retained member roles or saved sources",
  async (disabledDuring) => {
    await withAurotroneTestState({ scenario: "minimal" }, async ({ stateDir }) => {
      const config = {
        gateway: {
          aurotroneId: { enabled: disabledDuring === "profile preparation" },
          roles: { definitions: { operator: memberRoleImport.policy } },
        },
      };
      setRuntimeConfigSnapshot(config);
      const auro = await linkedAuro({ read: readStoredAuro, write: writeStoredAuro });
      const accountId = memberRoleImport.accountId;
      const peerKey = `iroh:${"a".repeat(64)}` as const;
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
      await auro.authority.bindToken("retained-browser", "operator", peerKey);
      const profile = await ensureCanonicalUserProfileForAurotroneIdIdentity({ accountId });
      await setCanonicalUserProfileRole(profile.id, null);
      const stored = (await readStoredAuro())!;
      delete stored.member_profile_roles;
      await writeStoredAuro(stored);
      const snapshot = { ...legacyMemberSnapshot(), profileId: profile.id };
      const target = {
        agentId: "main",
        sessionKey: "agent:main:disabled-id",
        sessionId: "disabled-id",
        storePath: path.join(stateDir, "agents/main/sessions/sessions.json"),
      };
      await replaceSessionEntry(target, {
        sessionId: target.sessionId,
        updatedAt: 1,
        lifecycleRevision: "retained",
        createdActor: { type: "human", source: "profile", id: profile.id },
      });
      await replaceSessionEntry(target, {
        sessionId: target.sessionId,
        updatedAt: 1,
        lifecycleRevision: "retained",
        createdActor: { type: "human", source: "profile", id: profile.id },
        operatorSources: { [profile.id]: snapshot },
        resumeAfterRestart: { operatorSource: { kind: "gateway", snapshot } },
      });
      const before = await readSessionEntryReadOnlyInWorker(target);
      expect(before?.operatorSources?.[profile.id]).toEqual(snapshot);
      expect(before?.resumeAfterRestart?.operatorSource).toEqual({ kind: "gateway", snapshot });
      let serviceConfig = config.gateway.aurotroneId;
      const gate = createEnteredGate();
      const prepare = profileAuthority.prepareUserProfileRoleAuthority;
      using preparation =
        disabledDuring === "profile preparation"
          ? vi
              .spyOn(profileAuthority, "prepareUserProfileRoleAuthority")
              .mockImplementationOnce(async (...args) => {
                const preparedProfile = await prepare(...args);
                await gate.hold();
                return preparedProfile;
              })
          : undefined;
      const service = createAurotroneIdService({
        getConfig: () => serviceConfig,
        getStateDir: () => stateDir,
        getGatewayServer: () => undefined,
        log: { info() {}, warn() {} },
      });
      try {
        const loading = service.loadTokenBindings();
        if (preparation) {
          await gate.entered;
          serviceConfig = { enabled: false };
          setRuntimeConfigSnapshot({
            ...config,
            gateway: { ...config.gateway, aurotroneId: serviceConfig },
          });
          gate.release();
        }
        await loading;
        expect(
          await checkDeviceTokenPeer({
            deviceId: "retained-browser",
            role: "operator",
            peerKey: undefined,
          }),
        ).toMatchObject({ ok: false, reason: "device-token-peer-mismatch" });
        expect
          .soft((await profileAuthority.prepareUserProfileRoleAuthority(profile.id))?.role)
          .toBeNull();
        expect.soft((await readStoredAuro())?.member_profile_roles).toBeUndefined();
        const entry = await readSessionEntryReadOnlyInWorker(target);
        expect.soft(entry?.operatorSources?.[profile.id]).toEqual(snapshot);
        expect
          .soft(entry?.resumeAfterRestart?.operatorSource)
          .toEqual({ kind: "gateway", snapshot });
        serviceConfig = { enabled: true };
        setRuntimeConfigSnapshot(
          withMissingMemberRolePresets({
            ...config,
            gateway: { ...config.gateway, aurotroneId: serviceConfig },
          }),
        );
        await service.reconcileRuntimePolicy();
        expect((await profileAuthority.prepareUserProfileRoleAuthority(profile.id))?.role).toBe(
          "operator",
        );
        expect((await readStoredAuro())?.member_profile_roles?.[accountId]).toBe(true);
        const migrated = { ...snapshot, assignedRole: "operator" };
        const enabledEntry = await readSessionEntryReadOnlyInWorker(target);
        expect(enabledEntry?.operatorSources?.[profile.id]).toEqual(migrated);
        expect(enabledEntry?.resumeAfterRestart?.operatorSource).toEqual({
          kind: "gateway",
          snapshot: migrated,
        });
      } finally {
        gate.release();
        await service.stop();
        setDeviceTokenBindingOwner(undefined);
        setDeviceTokenBindingsLoading(Promise.resolve());
      }
    });
  },
);
