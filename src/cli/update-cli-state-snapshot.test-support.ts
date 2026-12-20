import {
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
} from "../state/aurotrone-state-db.js";

export function initializeExistingUpdateProfile(env: NodeJS.ProcessEnv = process.env): void {
  openAurotroneStateDatabase({ env });
  closeAurotroneStateDatabaseForTest();
}
