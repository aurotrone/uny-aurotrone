import type { AurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.types.js";
import type { ConversationRef, SessionBindingRecord } from "./session-binding.types.js";

export const nativeSessionBindingSelection = Symbol.for("aurotrone.sessionBinding.nativeSelection");

export const nativeSessionBindingListBySessions = Symbol.for(
  "aurotrone.sessionBinding.nativeListBySessions",
);

export const nativeSessionBindingInspection = Symbol.for(
  "aurotrone.sessionBinding.nativeInspection",
);

export type NativeSessionBindingReads = {
  [nativeSessionBindingSelection]?: (
    refs: readonly ConversationRef[],
  ) => Promise<ReadonlyArray<SessionBindingRecord | null>>;
  [nativeSessionBindingListBySessions]?: (
    targetSessionKeys: readonly string[],
    context: AurotroneStateWorkerContext,
  ) => Promise<SessionBindingRecord[][]>;
  [nativeSessionBindingInspection]?: {
    capture(ref: ConversationRef): ConversationRef | null;
    assertCurrent(): void;
  };
};

export const expectedCurrentSessionBinding = Symbol.for("aurotrone.sessionBinding.expectedCurrent");
export type CurrentSessionBindingExpectation = {
  [expectedCurrentSessionBinding]?: SessionBindingRecord | null;
};
