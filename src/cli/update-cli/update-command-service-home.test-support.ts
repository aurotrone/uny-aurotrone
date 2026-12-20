import fs from "node:fs/promises";
import path from "node:path";
import { expect, vi } from "vitest";
import * as openAuroTmp from "../../infra/tmp-aurotrone-dir.js";
import { resolveManagedUpdateLeaseDatabasePath } from "../../infra/update-managed-service-handoff-lease.js";
import { withTestDir } from "../../test-helpers/temp-dir.js";
import { withEnvAsync } from "../../test-utils/env.js";

export async function withServiceHome(run: (home: string) => Promise<void>): Promise<void> {
  await withTestDir({ prefix: "aurotrone-update-service-" }, async (home) => {
    const temporary = vi.spyOn(openAuroTmp, "resolvePreferredAurotroneTmpDir").mockReturnValue(home);
    try {
      const databasePath = resolveManagedUpdateLeaseDatabasePath();
      expect(databasePath).toBe(path.join(home, "managed-update-handoffs.sqlite"));
      expect(await fs.realpath(path.dirname(databasePath))).toBe(home);
      await withEnvAsync(
        {
          HOME: home,
          USERPROFILE: home,
          APPDATA: path.join(home, "AppData"),
          AUROTRONE_GATEWAY_PORT: undefined,
          AUROTRONE_HOME: undefined,
          AUROTRONE_STATE_DIR: undefined,
          AUROTRONE_CONFIG_PATH: undefined,
          AUROTRONE_PROFILE: undefined,
          AUROTRONE_SUPERVISOR_MODE: undefined,
          AUROTRONE_SERVICE_MARKER: undefined,
          AUROTRONE_SERVICE_KIND: undefined,
        },
        () => run(home),
      );
    } finally {
      temporary.mockRestore();
    }
  });
}
