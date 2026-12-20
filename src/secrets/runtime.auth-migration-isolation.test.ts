import "../test-utils/prepare-compiled-subprocesses.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthProfileStoreFixture } from "../agents/auth-profiles/credential-fixtures.test-support.js";

let resolveApiKeyForProviderCore: typeof import("../agents/model-auth.js").resolveApiKeyForProviderCore;
let closeAurotroneAgentDatabasesForTest: typeof import("../state/aurotrone-agent-db.js").closeAurotroneAgentDatabasesForTest;
let withAurotroneTestState: typeof import("../test-utils/aurotrone-test-state.js").withAurotroneTestState;
let activateSecretsRuntimeSnapshot: typeof import("./runtime.js").activateSecretsRuntimeSnapshot;
let clearSecretsRuntimeSnapshot: typeof import("./runtime.js").clearSecretsRuntimeSnapshot;
let prepareSecretsRuntimeSnapshot: typeof import("./runtime.js").prepareSecretsRuntimeSnapshot;

describe("auth profile migration isolation", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({
      activateSecretsRuntimeSnapshot,
      clearSecretsRuntimeSnapshot,
      prepareSecretsRuntimeSnapshot,
    } = await import("./runtime.js"));
    ({ resolveApiKeyForProviderCore } = await import("../agents/model-auth.js"));
    ({ closeAurotroneAgentDatabasesForTest } = await import("../state/aurotrone-agent-db.js"));
    ({ withAurotroneTestState } = await import("../test-utils/aurotrone-test-state.js"));
    clearSecretsRuntimeSnapshot();
    closeAurotroneAgentDatabasesForTest();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    clearSecretsRuntimeSnapshot();
    closeAurotroneAgentDatabasesForTest();
    vi.unstubAllEnvs();
  });

  it("isolates one legacy owner and blocks env fallback without affecting a healthy agent", async () => {
    await withAurotroneTestState(
      {
        layout: "state-only",
        label: "auth-migration-isolation",
        env: {
          OPENAI_API_KEY: "fake-env-fallback-key",
        },
      },
      async (state) => {
        const legacyAgentDir = state.agentDir("legacy");
        const healthyAgentDir = state.agentDir("healthy");
        await state.writeText(
          "agents/legacy/agent/auth.json",
          `${JSON.stringify({ openai: { type: "api_key", key: "fake-legacy-key" } })}\n`,
        );
        await state.writeAuthProfiles(
          createAuthProfileStoreFixture({
            "openai:default": {
              type: "api_key",
              provider: "openai",
              key: "fake-healthy-key",
            },
          }),
          "healthy",
        );

        const snapshot = await prepareSecretsRuntimeSnapshot({
          config: {},
          env: state.env,
          agentDirs: [legacyAgentDir, healthyAgentDir],
          includeConfigRefs: false,
          allowUnavailableSecretOwners: true,
          loadablePluginOrigins: new Map(),
        });
        expect(snapshot.degradedOwners).toEqual([
          expect.objectContaining({
            ownerKind: "route",
            reason: "auth profile migration required",
            paths: ["auth-profile-legacy:legacy-auth"],
          }),
        ]);
        activateSecretsRuntimeSnapshot(snapshot);

        await expect(
          resolveApiKeyForProviderCore({ provider: "openai", agentDir: legacyAgentDir }),
        ).rejects.toMatchObject({
          code: "AUTH_PROFILE_MIGRATION_REQUIRED",
          action: "aurotrone doctor --fix",
          sourceKinds: ["legacy-auth"],
        });
        await expect(
          resolveApiKeyForProviderCore({
            provider: "openai",
            agentDir: healthyAgentDir,
            profileId: "openai:default",
            lockedProfile: true,
            store: snapshot.authStores.find((entry) => entry.agentDir === healthyAgentDir)?.store,
          }),
        ).resolves.toMatchObject({ apiKey: "fake-healthy-key" });
      },
    );
  });
});
