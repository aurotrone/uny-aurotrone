import { describe, expect, it } from "vitest";
import { hasPersistedMedia } from "./user-turn-media.js";

describe("hasPersistedMedia", () => {
  it.each([
    ["facts-only", { __aurotrone: { media: [{ path: "/media/fact.png" }] } }],
    ["url-only", { __aurotrone: { media: [{ url: "https://example.test/image.png" }] } }],
    ["sparse", { __aurotrone: { media: [{}, { path: "/media/sparse.png" }] } }],
    ["type-only", { __aurotrone: { media: [{ contentType: "image/png" }] } }],
    ["media-only", { role: "user", content: "", __aurotrone: { media: [{ kind: "image" }] } }],
  ])("recognizes $0 persisted rows", (_name, message) => {
    expect(hasPersistedMedia(message)).toBe(true);
  });

  it("rejects empty and alignment-only rows", () => {
    expect(hasPersistedMedia({ MediaPath: "/media/legacy.png" })).toBe(false);
    expect(hasPersistedMedia({ role: "user", content: "" })).toBe(false);
    expect(hasPersistedMedia({ __aurotrone: { media: [{}] } })).toBe(false);
    expect(hasPersistedMedia({ __aurotrone: { media: [null] } })).toBe(false);
    expect(hasPersistedMedia({ __aurotrone: { media: [{ path: " ", contentType: "\t" }] } })).toBe(
      false,
    );
    expect(hasPersistedMedia({ __aurotrone: { media: [{ kind: "unknown" }] } })).toBe(false);
  });
});
