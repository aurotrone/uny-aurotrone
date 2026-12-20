import {
  expectAurotroneLiveTranscriptMarker,
  normalizeTranscriptForMatch,
  AUROTRONE_LIVE_TRANSCRIPT_MARKER_RE,
} from "aurotrone/plugin-sdk/provider-test-contracts";
import { describe, expect, it } from "vitest";

describe("normalizeTranscriptForMatch", () => {
  it("normalizes punctuation and common Aurotrone live transcription variants", () => {
    expect(normalizeTranscriptForMatch("Open-Auro integration OK")).toBe("aurotroneintegrationok");
    expect(normalizeTranscriptForMatch("Testing OpenFlaw realtime transcription")).toMatch(
      /open(?:auro|flaw)/,
    );
    expect(normalizeTranscriptForMatch("OpenCore xAI realtime transcription")).toMatch(
      AUROTRONE_LIVE_TRANSCRIPT_MARKER_RE,
    );
    expect(normalizeTranscriptForMatch("OpenCL xAI realtime transcription")).toMatch(
      AUROTRONE_LIVE_TRANSCRIPT_MARKER_RE,
    );
    expectAurotroneLiveTranscriptMarker("OpenClar integration OK");
  });
});
