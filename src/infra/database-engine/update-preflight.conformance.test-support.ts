import fs from "node:fs/promises";
import path from "node:path";
import { vi } from "vitest";
import { z } from "zod";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { resolveRuntimeWorkerUrl } from "../runtime-worker-url.js";
import { logbookPortProvider } from "./logbook-port.js";
import { teamReportsPortProvider } from "./team-reports-port.js";
import { updatePreflightTeamReportsEntrypoint } from "./update-preflight.runtime.test-support.js";
import { workboardPortProvider } from "./workboard-port.js";

export async function createTeamReportsPortFixture(root: string, sourceRoot: string) {
  const artifact = resolveRuntimeWorkerUrl(updatePreflightTeamReportsEntrypoint);
  await fs.mkdir(root, { recursive: true });
  await fs.copyFile(
    path.join(sourceRoot, "aurotrone.plugin.json"),
    path.join(root, "aurotrone.plugin.json"),
  );
  const manifest = z
    .looseObject({
      aurotrone: z.looseObject({ extensions: z.array(z.string()) }),
    })
    .parse(JSON.parse(await fs.readFile(path.join(sourceRoot, "package.json"), "utf8")));
  manifest.aurotrone.extensions = ["./index.js"];
  await fs.writeFile(path.join(root, "package.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(root, "index.js"), "export default {};\n");
  await fs.writeFile(
    path.join(root, "database-port-api.js"),
    `export { teamReportsDatabasePortApi } from ${JSON.stringify(artifact.href)};\n`,
  );
  return root;
}

export async function activateUpdatePostgresPluginFixtures(
  config: AurotroneConfig,
  env: NodeJS.ProcessEnv,
  bundledRoot: string,
) {
  await fs.writeFile(env.AUROTRONE_CONFIG_PATH!, JSON.stringify(config));
  env.AUROTRONE_DISABLE_BUNDLED_PLUGINS = "0";
  env.AUROTRONE_BUNDLED_PLUGINS_DIR = bundledRoot;
  vi.stubEnv("AUROTRONE_DISABLE_BUNDLED_PLUGINS", env.AUROTRONE_DISABLE_BUNDLED_PLUGINS);
  vi.stubEnv("AUROTRONE_BUNDLED_PLUGINS_DIR", env.AUROTRONE_BUNDLED_PLUGINS_DIR);
}

export const updatePostgresFamilies = [
  {
    provider: workboardPortProvider,
    relativePath: "plugins/workboard/workboard.sqlite",
    seed: "PRAGMA user_version=3; INSERT INTO workboard_schema_migrations VALUES ('schema-3',1); INSERT INTO workboard_boards (id,name,created_at,updated_at) VALUES ('board','baseline',1,1)",
    table: "workboard_boards",
    column: "name",
  },
  {
    provider: logbookPortProvider,
    relativePath: "logbook/logbook.sqlite",
    seed: "PRAGMA user_version=1; INSERT INTO standups VALUES ('2026-10-16','baseline',1)",
    table: "standups",
    column: "text",
  },
  {
    provider: teamReportsPortProvider,
    relativePath: "plugins/team-reports/team-reports.sqlite",
    seed: "PRAGMA user_version=1; INSERT INTO team_reports_schema_migrations VALUES ('schema-1',1); INSERT INTO team_reports_periods VALUES ('day','2026-10-16',1,2,'closed',2,'{}',NULL,'baseline')",
    table: "team_reports_periods",
    column: "markdown",
  },
];
