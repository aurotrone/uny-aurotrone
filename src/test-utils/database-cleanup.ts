import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
} from "../state/aurotrone-state-db.js";

export async function closeStateDatabaseForTest(): Promise<void> {
  await closeAurotroneStateDatabaseAsync();
  closeAurotroneStateDatabaseForTest();
}

export async function closeDatabaseTestCohorts(
  closers: Iterable<() => void | Promise<void>>,
): Promise<void> {
  for (const close of closers) {
    await close();
  }
}
