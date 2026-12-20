import { withExistingAurotroneStateDatabaseReadOnly } from "../state/aurotrone-state-db-readonly.js";
import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db.js";
import { modelCatalogReadOperations } from "./remote-store.read.worker.js";

export function readRemoteModelCatalog(options: AurotroneStateDatabaseOptions = {}) {
  return withExistingAurotroneStateDatabaseReadOnly(
    ({ db }) => modelCatalogReadOperations["modelCatalog.remote.read"](undefined, db).row,
    options,
  );
}
