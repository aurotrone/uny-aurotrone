import fs from "node:fs";
import { expect, it, vi } from "vitest";
import { withinTest } from "../../../test/helpers/promise.js";
import { retainLegacyDefaultAgentId } from "../../config/legacy.default-agent-owner.js";
import { resolveInternalSessionEffectsIdentity } from "../../config/sessions/internal-session-key.js";
import * as sessionAccessor from "../../config/sessions/session-accessor.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { openNodeSqliteDatabase } from "../../infra/node-sqlite.js";
import { createDeferredCore } from "../../shared/deferred.js";
import { withAgentDatabasePreparationContext } from "../../state/agent-database-preparation-context.js";
import { createAgentDatabaseStartupObservation } from "../../state/agent-database-startup-observation.js";
import { closeAurotroneAgentDatabaseByPathAsync } from "../../state/aurotrone-agent-db-lifecycle.js";
import {
  inspectAurotroneAgentDatabaseOwner,
  isAurotroneAgentDatabaseOpen,
  resolveIncognitoAurotroneAgentSqlitePath,
} from "../../state/aurotrone-agent-db.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";
import { createTestCheckpoint } from "../entered-gate.test-support.js";
import {
  resolveSession,
  resolveSessionKeyForRequestCore,
  resolveStoredSessionKeyForSessionId,
} from "./session.js";

it("resolves session IDs without loading unrelated saved snapshots", async () => {
  await withAurotroneTestState({ label: "command-bounded-session-id" }, async (state) => {
    const storePath = state.statePath("sessions.sqlite");
    const sessionKey = "agent:main:selected";
    const cfg: AurotroneConfig = {
      agents: { entries: { main: {} } },
      session: { store: storePath },
    };
    await sessionAccessor.replaceSessionEntry(
      { agentId: "main", sessionKey, storePath },
      {
        sessionId: "selected-id",
        updatedAt: 1,
        skillsSnapshot: { prompt: "selected prompt", skills: [] },
      },
    );
    await sessionAccessor.replaceSessionEntry(
      { agentId: "main", sessionKey: "agent:main:unrelated", storePath },
      {
        sessionId: "unrelated-id",
        updatedAt: 1,
        skillsSnapshot: { prompt: "unrelated prompt", skills: [] },
      },
    );
    await closeAurotroneAgentDatabaseByPathAsync(storePath, "main");
    const database = openNodeSqliteDatabase(storePath);
    try {
      database
        .prepare("UPDATE session_entry_snapshots SET value_json = ? WHERE session_key = ?")
        .run("{", "agent:main:unrelated");
    } finally {
      database.close();
    }
    for (const resolve of [resolveStoredSessionKeyForSessionId, resolveSessionKeyForRequestCore]) {
      expect(await resolve({ cfg, agentId: "main", sessionId: "selected-id" })).toMatchObject({
        agentId: "main",
        sessionKey,
        sessionEntry: { skillsSnapshot: { prompt: "selected prompt", skills: [] } },
      });
    }
    await expect(
      resolveStoredSessionKeyForSessionId({ cfg, agentId: "main", sessionId: "unrelated-id" }),
    ).rejects.toThrow();
  });
});

it("resolves a partitioned global session id with legacy ownership", async () => {
  const sessionKey = "global";
  await withAurotroneTestState({ label: "command-partitioned-session-id" }, async (state) => {
    const storePath = state.statePath("sessions.json");
    const agentIds = ["main", "ops"];
    const cfg: AurotroneConfig = {
      agents: {
        entries: Object.fromEntries(agentIds.map((agentId) => [agentId, {}])),
      },
      session: { store: storePath },
    };
    retainLegacyDefaultAgentId(cfg, "main");
    for (const agentId of ["main", "ops"]) {
      await sessionAccessor.replaceSessionEntry(
        { agentId, sessionKey, storePath },
        { sessionId: `${agentId}-session`, updatedAt: Date.now(), label: agentId },
      );
    }

    expect(await resolveSessionKeyForRequestCore({ cfg, sessionId: "ops-session" })).toMatchObject({
      agentId: "ops",
      sessionKey,
      storePath,
      sessionEntry: { sessionId: "ops-session", label: "ops" },
    });
  });
});

it("keeps exact shared SQLite ownership separate from the scan agent and physical owner", async () => {
  await withAurotroneTestState({ label: "command-shared-session-id" }, async (state) => {
    const storePath = state.statePath("shared.sqlite");
    await sessionAccessor.replaceSessionEntry(
      { agentId: "main", sessionKey: "global", storePath },
      { sessionId: "unscoped-session", updatedAt: Date.now() },
    );
    await sessionAccessor.replaceSessionEntry(
      { agentId: "ops", sessionKey: "agent:ops:work", storePath },
      { sessionId: "scoped-session", updatedAt: Date.now() },
    );
    const cfg: AurotroneConfig = {
      agents: { ownership: "explicit", entries: { ops: {}, main: {} } },
      session: { store: storePath },
    };

    await expect(
      resolveSessionKeyForRequestCore({ cfg, sessionId: "unscoped-session" }),
    ).rejects.toThrowError(expect.objectContaining({ code: "AGENT_SELECTION_REQUIRED" }));
    expect(
      await resolveSessionKeyForRequestCore({ cfg, sessionId: "scoped-session" }),
    ).toMatchObject({
      agentId: "ops",
      sessionKey: "agent:ops:work",
      storePath,
    });
    for (const owner of ["ops", "retired"]) {
      const ownedCfg: AurotroneConfig = {
        ...cfg,
        agents: { ...cfg.agents, defaults: { sessionStore: { agentId: owner } } },
      };
      if (owner === "retired") {
        await expect(
          resolveSessionKeyForRequestCore({ cfg: ownedCfg, sessionId: "unscoped-session" }),
        ).rejects.toThrowError(expect.objectContaining({ code: "AGENT_SELECTION_REQUIRED" }));
      } else {
        expect(
          await resolveSessionKeyForRequestCore({ cfg: ownedCfg, sessionId: "unscoped-session" }),
        ).toMatchObject({ agentId: "ops", sessionKey: "global", storePath });
      }
    }
    expect(inspectAurotroneAgentDatabaseOwner(storePath)).toEqual({
      status: "owned",
      agentId: "main",
    });
  });
});

it.each(["work", "dashboard:incognito-work"])(
  "resolves the exact %s session without enumerating unrelated rows",
  async (key) => {
    await withAurotroneTestState({ label: "command-exact-session" }, async (state) => {
      const storePath = state.statePath("sessions.sqlite");
      const sessionKey = `agent:main:${key}`;
      const incognito = key.startsWith("dashboard:incognito-");
      const memoryPath = resolveIncognitoAurotroneAgentSqlitePath({ agentId: "main" });
      const cfg = {
        agents: { defaults: {} },
        session: { store: storePath, reset: { mode: "idle", idleMinutes: 60 } },
      } satisfies AurotroneConfig;
      const entry = {
        sessionId: "selected-session",
        updatedAt: Date.now(),
        sessionStartedAt: Date.now(),
        lastInteractionAt: Date.now(),
        thinkingLevel: "high",
        modelOverride: "gpt-5.6-luna",
        providerOverride: "openai",
        lifecycleRevision: "selected-revision",
        skillsSnapshot: { prompt: "selected prompt", skills: [] },
        ...(incognito ? { incognito: true as const } : {}),
      };
      await sessionAccessor.replaceSessionEntry({ sessionKey, storePath }, entry);
      if (!incognito) {
        await sessionAccessor.replaceSessionEntry(
          { sessionKey: "agent:main:unrelated", storePath },
          { sessionId: "unrelated-session", updatedAt: Date.now() },
        );
      }
      const list = vi.spyOn(sessionAccessor, "listSessionEntriesReadOnly");
      try {
        const resolved = await resolveSession({ cfg, sessionKey });
        expect(resolved).toMatchObject({
          sessionId: entry.sessionId,
          sessionKey,
          storePath: incognito ? memoryPath : storePath,
          isNewSession: false,
          persistedThinking: "high",
          sessionEntry: { ...entry, lifecycleRevision: expect.any(String) },
        });
        expect(list).not.toHaveBeenCalled();
        if (incognito) {
          expect(fs.existsSync(storePath)).toBe(false);
          expect(fs.existsSync(resolved.storePath)).toBe(false);
        }
      } finally {
        list.mockRestore();
      }
    });
  },
);

it.each([
  ["agent:main:assist:01M21F31SCNCCQQ3N4X43AY420", "agent:main:assist:01m21f31scnccqq3n4x43ay420"],
  ["agent:main:slack:channel:C0123ABCDEF", "agent:main:slack:channel:c0123abcdef"],
  ["agent:main:dm:Dana-Okafor", "agent:main:dm:dana-okafor"],
  ["agent:main:signal:group:AbCdEf123", "agent:main:signal:group:AbCdEf123"],
  ["agent:Main:Signal:group:AbCdEf123", "agent:main:signal:group:AbCdEf123"],
  ["agent:main:matrix:channel:!Room:Example.org", "agent:main:matrix:channel:!Room:Example.org"],
])("resolves explicit key %s to its persisted locator %s", async (sessionKey, canonicalKey) => {
  await withAurotroneTestState({ label: "command-uppercase-tail-session" }, async (state) => {
    const storePath = state.statePath("sessions.sqlite");
    const cfg = {
      agents: { defaults: {} },
      session: { store: storePath, reset: { mode: "idle", idleMinutes: 60 } },
    } satisfies AurotroneConfig;

    const first = await resolveSession({ cfg, sessionKey });
    expect(first.sessionKey).toBe(canonicalKey);
    expect(first.sessionEntry).toBeUndefined();
    expect(first.isNewSession).toBe(true);
    await sessionAccessor.replaceSessionEntry(
      { sessionKey, storePath },
      { sessionId: first.sessionId, updatedAt: Date.now(), sessionStartedAt: Date.now() },
    );

    for (const spelling of [sessionKey, canonicalKey]) {
      const next = await resolveSession({ cfg, sessionKey: spelling });
      expect(next.sessionKey).toBe(canonicalKey);
      expect(next.sessionId).toBe(first.sessionId);
      expect(next.isNewSession).toBe(false);
      expect(next.sessionEntry?.sessionId).toBe(first.sessionId);
    }
  });
});

it.each([
  ["agent:main:signal:group:AbC123", "agent:main:signal:group:abc123"],
  [
    "agent:main:matrix:channel:!AbC123:example.org",
    "agent:main:matrix:channel:!abc123:example.org",
  ],
])("keeps case-sensitive peers %s and %s in separate sessions", async (upper, lower) => {
  await withAurotroneTestState({ label: "command-case-sensitive-peers" }, async (state) => {
    const storePath = state.statePath("sessions.sqlite");
    const cfg = {
      agents: { defaults: {} },
      session: { store: storePath, reset: { mode: "idle", idleMinutes: 60 } },
    } satisfies AurotroneConfig;

    for (const sessionKey of [upper, lower]) {
      const created = await resolveSession({ cfg, sessionKey });
      await sessionAccessor.replaceSessionEntry(
        { sessionKey, storePath },
        { sessionId: created.sessionId, updatedAt: Date.now(), sessionStartedAt: Date.now() },
      );
    }
    const a = await resolveSession({ cfg, sessionKey: upper });
    const b = await resolveSession({ cfg, sessionKey: lower });

    expect([a.sessionKey, b.sessionKey]).toEqual([upper, lower]);
    expect(a.sessionEntry?.sessionId).toBe(a.sessionId);
    expect(b.sessionEntry?.sessionId).toBe(b.sessionId);
    expect(a.sessionId).not.toBe(b.sessionId);
  });
});

it.each(["agent:main:MAIN", "agent:main:Main"])(
  "routes the mixed-case main alias %s to the configured main session",
  async (sessionKey) => {
    await withAurotroneTestState({ label: "command-main-alias-case" }, async (state) => {
      const cfg = {
        agents: { defaults: {} },
        session: { store: state.statePath("sessions.sqlite"), mainKey: "work" },
      } satisfies AurotroneConfig;

      expect((await resolveSession({ cfg, sessionKey })).sessionKey).toBe("agent:main:work");
    });
  },
);

it("does not provision a missing incognito lookup or select a hidden run-owned entry", async () => {
  await withAurotroneTestState({ label: "command-private-session" }, async (state) => {
    const storePath = state.statePath("sessions.sqlite");
    const cfg = { agents: { defaults: {} }, session: { store: storePath } };
    const incognitoPath = resolveIncognitoAurotroneAgentSqlitePath({ agentId: "main" });
    expect(
      (
        await resolveSessionKeyForRequestCore({
          cfg,
          sessionKey: "agent:main:dashboard:incognito-missing",
        })
      ).sessionEntry,
    ).toBeUndefined();
    expect(isAurotroneAgentDatabaseOpen(incognitoPath)).toBe(false);
    expect(fs.existsSync(storePath)).toBe(false);

    const hidden = resolveInternalSessionEffectsIdentity({ agentId: "main", runId: "hidden-run" });
    await sessionAccessor.replaceSessionEntry(
      { sessionKey: hidden.sessionKey, storePath },
      { sessionId: hidden.sessionId, updatedAt: Date.now() },
    );
    expect(
      (await resolveSessionKeyForRequestCore({ cfg, sessionKey: hidden.sessionKey })).sessionEntry,
    ).toBeUndefined();
    expect(
      (await resolveSessionKeyForRequestCore({ cfg, sessionKey: hidden.sessionKey.toUpperCase() }))
        .sessionEntry,
    ).toBeUndefined();
  });
});

it.for(["key", "id"] as const)(
  "waits for only the selected session's recovery before capturing its entry (%s)",
  async (target, { signal }) => {
    await withAurotroneTestState({ label: "command-session-recovery" }, async (state) => {
      const storePath = state.statePath("sessions.sqlite");
      const cfg = { agents: { entries: { main: {} } }, session: { store: storePath } };
      const sessionKey = "agent:main:resuming";
      const scope = { agentId: "main", storePath, sessionKey };
      for (const key of ["resuming", "healthy"]) {
        await sessionAccessor.replaceSessionEntry(
          { ...scope, sessionKey: `agent:main:${key}` },
          { sessionId: `${key}-id`, updatedAt: Date.now(), thinkingLevel: "low" },
        );
      }
      const recovery = createDeferredCore();
      const completion = createDeferredCore();
      const entered = createTestCheckpoint();
      const owner = createAgentDatabaseStartupObservation(new Map(), signal);
      owner.registerInputRecovery("main", {
        sessions: new Map([[sessionKey, recovery.promise]]),
        completion: completion.promise,
      });
      const wait = owner.waitForAgentPreparation;
      vi.spyOn(owner, "waitForAgentPreparation").mockImplementation((agentId, options) => {
        const pending = wait(agentId, options);
        if (options?.forInput && options.sessionKey === sessionKey) {
          entered.resolve();
        }
        return pending;
      });
      await withAgentDatabasePreparationContext(
        () => owner,
        async () => {
          const pending = resolveSession({
            cfg,
            agentId: "main",
            signal,
            ...(target === "key" ? { sessionKey } : { sessionId: "resuming-id" }),
          });
          try {
            await entered.waitBefore(
              pending,
              "session entry resolved before retained input admission",
              signal,
            );
            const healthy = await withinTest(
              resolveSession({
                cfg,
                agentId: "main",
                sessionId: "healthy-id",
                signal,
              }),
              signal,
            );
            expect(healthy.sessionKey).toBe("agent:main:healthy");
            await sessionAccessor.replaceSessionEntry(scope, {
              sessionId: "resuming-id",
              updatedAt: Date.now(),
              thinkingLevel: "high",
            });
            recovery.resolve();
            expect(await withinTest(pending, signal)).toMatchObject({
              sessionKey,
              persistedThinking: "high",
              sessionEntry: { thinkingLevel: "high" },
            });
          } finally {
            recovery.resolve();
            completion.resolve();
            await pending.catch(() => undefined);
          }
        },
      );
    });
  },
);
