import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AurotroneAgentDatabaseRegistrationCommit } from "./aurotrone-agent-db-contract.js";
import { prepareAurotroneAgentDatabaseRegistrySnapshotRead as prepareSnapshot } from "./aurotrone-agent-db-registry-listing.js";
import { registerAurotroneAgentDatabase } from "./aurotrone-agent-db-registry.js";
import * as validation from "./aurotrone-agent-db-validation-cache.js";
import { openAurotroneAgentDatabase } from "./aurotrone-agent-db.js";
import { useRegistrationFixture } from "./aurotrone-agent-registration.test-support.js";
import { closeAurotroneStateDatabaseAsync } from "./aurotrone-state-db-cache.js";
import {
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
} from "./aurotrone-state-db.js";

const { createFixture, observeStores } = useRegistrationFixture();

describe("agent registration commit publication", () => {
  it.each([false, true])(
    "follows an owned registration after a preceding commit only when unchanged (%s)",
    async (unrelated) => {
      const fixture = createFixture();
      const snapshot = await prepareSnapshot(
        { env: fixture.env },
        (mutation) => unrelated && mutation.sources.every((source) => source.agentId === "other"),
      ).read();
      openAurotroneAgentDatabase({ agentId: "other", env: fixture.env });
      let follow = true;
      const registration = fixture.capture({
        onRegistryChange(change) {
          if (follow) {
            snapshot.followRegistration(change);
          }
        },
      });
      try {
        if (unrelated) {
          expect(() => registration.begin()).not.toThrow();
          expect(snapshot.assertCurrent).not.toThrow();
        } else {
          expect(() => registration.begin()).toThrow("invalidated registry");
          expect(snapshot.assertCurrent).toThrow("registry changed");
        }
      } finally {
        follow = false;
        registration.finish();
      }
    },
  );

  it.each([false, true])(
    "clears pre-activation pending registration (admission throws=%s)",
    async (throws) => {
      const fixture = createFixture();
      const assertCurrent = vi.fn(() => fixture.admission.assertCurrent());
      const registration = fixture.capture({ admission: { ...fixture.admission, assertCurrent } });
      registration.begin();
      const prepared = prepareSnapshot({ env: fixture.env }, () => false);
      try {
        await expect(prepared.read()).rejects.toThrow(
          "Agent database registry ownership is changing during discovery",
        );
        if (throws) {
          assertCurrent.mockImplementation(() => {
            throw new Error("existing schema scope ended");
          });
          expect(() => registration.finish()).toThrow("existing schema scope ended");
        }
      } finally {
        registration.finish();
      }
      const after = await prepared.read();
      expect(after.result).toEqual({ status: "available", entries: [] });
      expect(after.assertCurrent).not.toThrow();
    },
  );

  it.each([false, true])(
    "requires following the owned registration commit (follow=%s)",
    async (followCommit) => {
      const fixture = createFixture();
      const snapshot = await prepareSnapshot({ env: fixture.env }, () => false).read();
      let follow = true;
      const registration = fixture.capture({
        onRegistryChange: (change) => {
          if (follow) {
            snapshot.followRegistration(change);
          }
        },
      });
      const other = fixture.capture({
        agentId: "other",
        agentPath: `${fixture.target.path}.other`,
      });
      try {
        registration.begin();
        expect(snapshot.assertCurrent).not.toThrow();
        other.begin();
        expect(snapshot.assertCurrent).toThrow("ownership is changing");
        other.finish();
        expect(snapshot.assertCurrent).not.toThrow();
        follow = followCommit;
        registration.recordCommitted(fixture.receipt);
        if (followCommit) {
          expect(snapshot.assertCurrent).not.toThrow();
        } else {
          expect(snapshot.assertCurrent).toThrow("registry changed");
        }
        registration.finish();
        if (followCommit) {
          expect(snapshot.assertCurrent).not.toThrow();
        }
      } finally {
        other.finish();
        registration.finish();
      }
    },
  );

  it.each(["COMMIT", "ROLLBACK"])(
    "settles registration witnesses and topology after outer %s",
    (outcome) => {
      const fixture = createFixture();
      const { trace, facts } = observeStores(fixture.shared);
      const witness = vi.fn((_receipt: AurotroneAgentDatabaseRegistrationCommit) => {
        trace.push({ kind: "commit", inTransaction: fixture.shared.db.isTransaction });
      });

      const rollback = new Error("rollback registration fixture");
      const write = () =>
        runAurotroneStateWriteTransaction(
          () => {
            registerAurotroneAgentDatabase(fixture.target, { committed: witness });
            expect(witness).not.toHaveBeenCalled();
            expect({ trace, facts }).toEqual({ trace: [], facts: [] });
            if (outcome === "ROLLBACK") {
              throw rollback;
            }
          },
          { env: fixture.env },
        );

      if (outcome === "ROLLBACK") {
        expect(write).toThrow(rollback);
        expect(witness).not.toHaveBeenCalled();
        expect({ trace, facts }).toEqual({ trace: [], facts: [] });
        expect(fixture.registrations()).toEqual([]);
        return;
      }
      write();
      expect(witness).toHaveBeenCalledExactlyOnceWith(fixture.receipt);
      expect(facts).toEqual([true]);
      expect(trace).toEqual([
        { kind: "commit", inTransaction: false },
        { kind: "stores", inTransaction: false },
      ]);
      expect(fixture.registrations()).toEqual(fixture.entries);
    },
  );

  it("invalidates lazy registry snapshots across worker registration settlement", async () => {
    const fixture = createFixture();
    const prepared = prepareSnapshot({ env: fixture.env });
    const before = await prepared.read();
    expect(before.result).toEqual({ status: "available", entries: [] });
    const registration = fixture.capture();

    registration.begin();
    expect(before.assertCurrent).toThrow("registry changed");
    expect(prepared.assertCurrent).toThrow("registry changed");
    const during = await prepared.read();
    prepared.assertCurrent();
    expect(before.assertCurrent).toThrow("registry changed");
    expect(during.result).toEqual({ status: "available", entries: [] });
    registerAurotroneAgentDatabase(fixture.target, {
      committed: (receipt) => registration.recordCommitted(receipt),
    });
    expect(during.assertCurrent).toThrow("registry changed");
    const committed = await prepared.read();
    committed.assertCurrent();
    registration.finish();

    expect(committed.assertCurrent).toThrow("registry changed");
    const after = await prepared.read();
    after.assertCurrent();
    expect(after.result).toEqual({
      status: "available",
      entries: fixture.entries,
    });
  });

  it.each(["import artifact", "revoked start"])("does not register or publish a %s", (reason) => {
    const fixture = createFixture();
    const { trace } = observeStores(fixture.shared);
    const witness = vi.fn();
    const refused = new Error("Registration source revoked before its write");
    const starting = vi.fn(() => {
      throw refused;
    });
    const register = () =>
      registerAurotroneAgentDatabase(
        reason === "import artifact"
          ? {
              ...fixture.target,
              path: path.join(fixture.env.AUROTRONE_STATE_DIR, "imports", "copy.sqlite"),
            }
          : fixture.target,
        { starting, committed: witness },
      );

    if (reason === "import artifact") {
      register();
      expect(starting).not.toHaveBeenCalled();
    } else {
      expect(register).toThrow(refused);
    }
    expect(witness).not.toHaveBeenCalled();
    expect(trace).toEqual([]);
    expect(fixture.registrations()).toEqual([]);
  });

  it("retains the registration witness when validation publication fails after COMMIT", () => {
    const fixture = createFixture();
    const { trace } = observeStores(fixture.shared);
    const witness = vi.fn();
    const failure = new Error("validation publication failed after registration");
    vi.spyOn(validation, "setAurotroneAgentDatabaseValidation").mockImplementationOnce(() => {
      throw failure;
    });

    expect(() =>
      openAurotroneAgentDatabase(fixture.target, undefined, { committed: witness }),
    ).toThrow(failure);

    expect(witness).toHaveBeenCalledExactlyOnceWith(fixture.receipt);
    expect(trace).toEqual([{ kind: "stores", inTransaction: false }]);
    expect(fixture.registrations()).toEqual(fixture.entries);
  });

  it("refuses to publish a committed receipt into a replacement shared generation", async () => {
    const fixture = createFixture();
    const registration = fixture.capture();
    const local = observeStores(fixture.shared);
    registration.begin();
    const witness = vi.fn((receipt: AurotroneAgentDatabaseRegistrationCommit) => {
      registration.recordCommitted(receipt);
    });
    registerAurotroneAgentDatabase(fixture.target, { committed: witness });
    expect(witness).toHaveBeenCalledExactlyOnceWith(fixture.receipt);
    expect(local.trace).toEqual([{ kind: "stores", inTransaction: false }]);
    local.stop();

    await closeAurotroneStateDatabaseAsync();
    expect(() => fixture.admission.assertCurrent()).toThrow();
    const current = openAurotroneStateDatabase({ env: fixture.env });
    const parent = observeStores(current);
    registration.finish();
    registration.finish();

    expect(parent.trace).toEqual([]);
    expect(fixture.registrations()).toEqual(fixture.entries);
  });
});
