import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { migrateLegacyDevicePairingStore } from "./device-pairing-migration.js";
import { migrateLegacyNodePairingStore } from "./node-pairing-migration.js";
import { listLegacyPairingStoreFiles } from "./pairing-files.js";
import { withLegacyMigrationStateLock } from "./state-migrations.lock.js";

export async function migrateDoctorPairingStores(params: {
  stateDir: string;
  env: NodeJS.ProcessEnv;
  cfg: AurotroneConfig;
}) {
  if ((await listLegacyPairingStoreFiles(params.stateDir)).length === 0) {
    return { changes: [], warnings: [] };
  }
  return withLegacyMigrationStateLock({
    ...params,
    label: "legacy pairing stores",
    releaseLabel: "Pairing store",
    run: async () => {
      const changes: string[] = [];
      const warnings: string[] = [];
      const log = {
        info: (message: string) => changes.push(message),
        warn: (message: string) => warnings.push(message),
      };
      await migrateLegacyDevicePairingStore({ baseDir: params.stateDir, cfg: params.cfg, log });
      await migrateLegacyNodePairingStore({ baseDir: params.stateDir, cfg: params.cfg, log });
      return { changes, warnings, warningDisposition: "recoverable" };
    },
  });
}
