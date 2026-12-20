import fs from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { closeAurotroneAgentDatabasesForTest } from "../../../../src/state/aurotrone-agent-db.js";
import {
  createAurotroneTestInstance,
  type AurotroneTestInstance,
} from "../../../helpers/aurotrone-test-instance.js";
import {
  type CodexAuthMigrationShape,
  runCodexAuthDoctorMigrationProof,
} from "./codex-auth-product-proof.test-support.js";

type MigrationCell = {
  name: string;
  shape: CodexAuthMigrationShape;
};

const cells: MigrationCell[] = [
  {
    name: "oauth-only",
    shape: "oauth-only",
  },
  {
    name: "mixed-no-pin",
    shape: "mixed",
  },
];

let instance: AurotroneTestInstance | undefined;

afterEach(async () => {
  closeAurotroneAgentDatabasesForTest();
  await instance?.cleanup();
  instance = undefined;
});

describe("Codex doctor migration product proof", () => {
  it.each(cells)(
    "repairs the $name legacy store into canonical per-agent SQLite",
    { timeout: 180_000 },
    async ({ name, shape }) => {
      instance = await createAurotroneTestInstance({
        name: `qa-codex-doctor-${name}`,
      });

      const accountId = `qa-codex-${name}-account`;
      const canonicalStore = await runCodexAuthDoctorMigrationProof(instance, {
        accountId,
        oauthAccess: "test-access",
        shape,
      });

      const afterRepair = await fs.readFile(instance.configPath, "utf8");
      const repeat = await instance.cli(["doctor", "--fix", "--yes", "--non-interactive"], {
        timeoutMs: 120_000,
      });
      expect(repeat.code, repeat.stderr).toBe(0);
      const afterRepeat = await fs.readFile(instance.configPath, "utf8");
      expect(JSON.parse(afterRepair).plugins?.entries?.codex?.enabled).toBe(true);
      expect(afterRepeat === afterRepair).toBe(true);

      console.log(
        `[qa-codex-doctor-migration-product-proof] ${JSON.stringify({
          cell: name,
          canonicalProfileIds: Object.keys(canonicalStore?.profiles ?? {}).toSorted(),
          openaiOrder: canonicalStore?.order?.openai,
          legacyJsonRemoved: true,
        })}`,
      );
    },
  );
});
