import { expect, it } from "vitest";
import { STOPPED_PARTIAL_MODEL_TAG } from "../../shared/transcript-only-aurotrone-assistant.js";
import { extractTranscriptIndexEntry } from "./session-transcript-projection-append.js";

const abort = { aborted: true, origin: "rpc", runId: "run-1" };

it.each([
  {
    name: "a stopped text partial indexes its streamed text only",
    message: {
      content: [
        { type: "text", text: "partial answer" },
        { type: "text", text: STOPPED_PARTIAL_MODEL_TAG },
      ],
      aurotroneDisplayContent: [{ type: "text", text: "partial answer" }],
      aurotroneAbort: abort,
    },
    expected: "partial answer",
  },
  {
    name: "a stopped media-only partial is not indexed",
    message: {
      content: [{ type: "text", text: STOPPED_PARTIAL_MODEL_TAG }],
      aurotroneDisplayContent: [{ type: "image", url: "/media/partial.png" }],
      aurotroneAbort: abort,
    },
    expected: undefined,
  },
  {
    name: "a row without display content is unchanged",
    message: { content: [{ type: "text", text: `reply ${STOPPED_PARTIAL_MODEL_TAG}` }] },
    expected: `reply ${STOPPED_PARTIAL_MODEL_TAG}`,
  },
])("search index: $name", ({ message, expected }) => {
  const entry = extractTranscriptIndexEntry(
    { type: "message", id: "event-1", message: { role: "assistant", ...message } },
    1,
  );
  expect(entry?.text).toBe(expected);
});
