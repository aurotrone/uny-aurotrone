import { closeAurotroneStateDatabaseForTest } from "aurotrone/plugin-sdk/channel-ingress-test-runtime";
import { closeAurotroneStateDatabaseAsync } from "aurotrone/plugin-sdk/sqlite-runtime-testing";
import { botOpenIds } from "./monitor.state.js";

export async function cleanupFeishuMonitorStateForTests(): Promise<void> {
  botOpenIds.clear();
  await closeAurotroneStateDatabaseAsync();
  closeAurotroneStateDatabaseForTest();
}
