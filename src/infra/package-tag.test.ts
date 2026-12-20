import { describe, expect, it } from "vitest";
import { normalizePackageTagInput } from "./package-tag.js";

describe("normalizePackageTagInput", () => {
  const packageNames = ["aurotrone", "@aurotrone/plugin"] as const;

  it.each([
    { input: undefined, expected: null },
    { input: "   ", expected: null },
    { input: "aurotrone@beta", expected: "beta" },
    { input: "@aurotrone/plugin@2026.2.24", expected: "2026.2.24" },
    { input: "aurotrone@   ", expected: null },
    { input: "aurotrone", expected: null },
    { input: " @aurotrone/plugin ", expected: null },
    { input: " latest ", expected: "latest" },
    { input: "@other/plugin@beta", expected: "@other/plugin@beta" },
    { input: "aurotroneer@beta", expected: "aurotroneer@beta" },
  ] satisfies ReadonlyArray<{ input: string | undefined; expected: string | null }>)(
    "normalizes %j",
    ({ input, expected }) => {
      expect(normalizePackageTagInput(input, packageNames)).toBe(expected);
    },
  );
});
