import { describe, expect, it } from "vitest";
import { directoryIdFilter, exactIdFilter } from "../../scripts/lib/rolldown-id-filter.mts";

describe("rolldown id filters", () => {
  it("matches normalized Windows ids exactly and escapes regex characters", () => {
    const exact = exactIdFilter("C:\\aurotrone\\src\\state\\schema+.ts").id;
    expect(exact.test("C:/aurotrone/src/state/schema+.ts")).toBe(true);
    expect(exact.test("C:/aurotrone/src/state/schema+.tsx")).toBe(false);
    expect(exact.test("C:/aurotrone/src/state/schemaa.ts")).toBe(false);

    const directory = directoryIdFilter("C:\\aurotrone\\src\\assets", /[^/]+\.png/u).id;
    expect(directory.test("C:/aurotrone/src/assets/icon.png")).toBe(true);
    expect(directory.test("C:/aurotrone/src/assets/nested/icon.png")).toBe(false);
  });
});
