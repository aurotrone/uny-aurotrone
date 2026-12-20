import { expect, it } from "vitest";
import { findSourceImportBackedges } from "../../../test/helpers/source-import-closure.js";

it("keeps database registration independent of schema and ownership operation runtimes", () => {
  expect(
    findSourceImportBackedges("src/cli/program/register.database.ts", [
      "src/state/aurotrone-agent-schema-inspection.ts",
      "src/state/aurotrone-database-preflight.ts",
      "src/state/aurotrone-state-db-maintenance.ts",
      "src/state/aurotrone-state-ownership-operations.ts",
      "src/state/aurotrone-state-ownership.ts",
    ]),
  ).toEqual([]);
});
