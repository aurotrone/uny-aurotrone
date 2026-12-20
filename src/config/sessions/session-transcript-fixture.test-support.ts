import { openAurotroneAgentDatabase } from "../../state/aurotrone-agent-db.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";
import type { AurotroneTestState } from "../../test-utils/aurotrone-test-state.js";

export function transcriptScope(env: NodeJS.ProcessEnv, sessionId: string, storePath: string) {
  return { agentId: "main", env, sessionId, sessionKey: `agent:main:${sessionId}`, storePath };
}

export function withTranscriptDatabase<T>(
  sessionId: string,
  run: (fixture: {
    state: AurotroneTestState;
    database: ReturnType<typeof openAurotroneAgentDatabase>;
    scope: ReturnType<typeof transcriptScope>;
  }) => Promise<T>,
) {
  return withAurotroneTestState({ scenario: "minimal" }, (state) => {
    const database = openAurotroneAgentDatabase({ agentId: "main", env: state.env });
    return run({ state, database, scope: transcriptScope(state.env, sessionId, database.path) });
  });
}
