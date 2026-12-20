import path from "node:path";
import { expect } from "vitest";
import {
  listSessionParticipantsReadOnly,
  upsertSessionEntryCore,
} from "../../config/sessions/session-accessor.js";
import { runAurotroneAgentWriteAdmission } from "../../state/aurotrone-agent-write-admission.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";

export async function expectAcpSessionParticipantInput(
  sessionKey: string,
  dispatch: () => Promise<void>,
) {
  await withAurotroneTestState({ scenario: "minimal" }, async (state) => {
    const scope = {
      agentId: "codex-acp",
      env: state.env,
      sessionKey,
      storePath: path.join(state.sessionsDir("codex-acp"), "sessions.json"),
    };
    await upsertSessionEntryCore(scope, {
      sessionId: "acp-participant-session",
      updatedAt: 1,
    });
    await dispatch();
    await Promise.resolve();
    await runAurotroneAgentWriteAdmission({ agentId: "codex-acp", env: state.env }, () => undefined);
    expect(listSessionParticipantsReadOnly(scope).get(sessionKey)).toHaveLength(1);
  });
}
