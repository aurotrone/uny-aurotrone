import { expect, it } from "vitest";
import { registerAurotroneAgentDatabase } from "../../state/aurotrone-agent-db-registry.js";
import { openAurotroneAgentDatabase } from "../../state/aurotrone-agent-db.js";
import { resolveAurotroneAgentSqlitePath } from "../../state/aurotrone-agent-db.paths.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";
import { replaceSessionEntrySync } from "./session-accessor.sqlite-entry.js";
import { prepareLeaseFacts } from "./session-delivery-generation.js";

it.each([
  ...(["same", "unrelated"] as const).map((change) => ({
    change,
    location: "shared",
  })),
  ...(["same", "unrelated"] as const).map((change) => ({
    change,
    location: "canonical",
  })),
])(
  "retains only unchanged $location sharing sources after a $change registry publication",
  async ({ change, location }) => {
    await withAurotroneTestState({ scenario: "minimal" }, async (state) => {
      const canonical = location === "canonical";
      const storePath = canonical
        ? resolveAurotroneAgentSqlitePath({ agentId: "main", env: state.env })
        : state.statePath("shared.sqlite");
      const registration = { agentId: "main", path: storePath, env: state.env };
      openAurotroneAgentDatabase(registration);
      const agentId = canonical ? "main" : "ops";
      const target = { agentId, sessionKey: `agent:${agentId}:registry-sharing` };
      replaceSessionEntrySync(
        { ...target, storePath },
        { sessionId: "registry-sharing", lifecycleRevision: "first", updatedAt: 1 },
      );
      const prepared = await prepareLeaseFacts({
        ...target,
        storePath,
        sessionId: "registry-sharing",
        lifecycleRevision: "first",
      });
      try {
        if (change === "unrelated") {
          openAurotroneAgentDatabase({ agentId: "neighbor", env: state.env });
        } else {
          registerAurotroneAgentDatabase(registration);
        }
        prepared.assertCurrent();
        expect(prepared.prepareRead()).toBeUndefined();
      } finally {
        prepared.release();
      }
    });
  },
);
