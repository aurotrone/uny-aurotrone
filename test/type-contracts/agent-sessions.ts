import type { SessionManager } from "aurotrone/plugin-sdk/agent-sessions";
import { expectTypeOf } from "vitest";

expectTypeOf<SessionManager["persist"]>().toBeFunction();

expectTypeOf<typeof import("aurotrone/plugin-sdk/agent-sessions")>().not.toHaveProperty(
  "prepareSessionToolResult",
);
expectTypeOf<typeof import("aurotrone/plugin-sdk/agent-sessions")>().not.toHaveProperty(
  "setSessionToolResultPreparer",
);
