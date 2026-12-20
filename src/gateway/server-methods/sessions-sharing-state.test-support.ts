import { upsertSessionEntryCore } from "../../config/sessions/session-accessor.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";

export function seedSharingSession(
  sessionKey: string,
  sessionId: string,
  entry: Parameters<typeof upsertSessionEntryCore>[1] = {},
  agentId = "main",
) {
  return upsertSessionEntryCore({ agentId, sessionKey }, { updatedAt: 1, sessionId, ...entry });
}

export function seedSharedProfileSession(
  sessionKey: string,
  sessionId: string,
  profileId: string,
  agentId = "main",
) {
  return seedSharingSession(
    sessionKey,
    sessionId,
    {
      createdActor: { type: "human", source: "profile", id: profileId },
      visibility: "shared",
    },
    agentId,
  );
}

export function createSharingState(initialize: () => unknown) {
  return (run: Parameters<typeof withAurotroneTestState>[1]) =>
    withAurotroneTestState({ scenario: "minimal", prepareProfileCatalog: true }, async (state) => {
      await initialize();
      await run(state);
    });
}
