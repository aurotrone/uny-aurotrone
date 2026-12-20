import fs from "node:fs";
import {
  installDatabaseProcessRole,
  withEngineStoreAdmission,
} from "../infra/database-engine/admission-scope.js";
import { resolveDatabaseEngineSelection } from "../infra/database-engine/config.js";
import { installDatabaseEngineSelection } from "../infra/database-engine/context.js";
import { closeAurotroneStateDatabaseAsync } from "../state/aurotrone-state-db-cache.js";
import { openAurotroneStateDatabase } from "../state/aurotrone-state-db.js";

installDatabaseProcessRole("cli-oneshot");
const config = JSON.parse(fs.readFileSync(process.env.AUROTRONE_CONFIG_PATH!, "utf8"));
installDatabaseEngineSelection(await resolveDatabaseEngineSelection(config));
withEngineStoreAdmission(() => openAurotroneStateDatabase());
await closeAurotroneStateDatabaseAsync();
