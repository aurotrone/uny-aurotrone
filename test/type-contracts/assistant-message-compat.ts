import type { AssistantMessage } from "aurotrone/plugin-sdk/llm";
import { expectTypeOf } from "vitest";

const delivery: NonNullable<AssistantMessage["aurotroneDelivery"]> = {
  textPhaseRequiresTerminal: true,
};
expectTypeOf(delivery.textPhaseRequiresTerminal).toEqualTypeOf<true | undefined>();
