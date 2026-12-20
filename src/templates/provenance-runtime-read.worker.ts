import { assertAurotroneStateDatabaseOwner } from "../state/aurotrone-state-db-maintenance.js";
import {
  withExistingAurotroneStateDatabaseArtifactPreservingReadOnly,
  withExistingAurotroneStateDatabaseReadOnly,
} from "../state/aurotrone-state-db-readonly.js";
import type { WorkerOperationContext } from "../state/worker-operation-registry.js";
import { readTemplateInstallSchemaVersionRows } from "./provenance-runtime-read.kernel.js";

export const templateInstallSchemaOperations = {
  "templates.install-schema-versions": (
    input: { artifactPreservingReadOnly: boolean },
    context: WorkerOperationContext,
  ) => {
    const read = input.artifactPreservingReadOnly
      ? withExistingAurotroneStateDatabaseArtifactPreservingReadOnly
      : withExistingAurotroneStateDatabaseReadOnly;
    return read(({ db, path: pathname }) => {
      assertAurotroneStateDatabaseOwner(db, { pathname });
      return readTemplateInstallSchemaVersionRows(db);
    }, context.stateOptions());
  },
};
