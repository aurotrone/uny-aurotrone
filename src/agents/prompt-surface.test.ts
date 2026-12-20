// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildAurotroneToolFallbackText } from "./prompt-surface.js";

describe("buildAurotroneToolFallbackText", () => {
  it("does not invent tool names when the structured list is unavailable", () => {
    const text = buildAurotroneToolFallbackText({
      surface: "aurotrone_main",
    });

    expect(text).toMatch(/\S/);
    expect(text).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
  });
});
