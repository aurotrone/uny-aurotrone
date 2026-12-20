import { onTestFinished } from "vitest";
import { createConfigIO } from "../config/config.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { createAurotroneTestState } from "../test-utils/aurotrone-test-state.js";

export async function createInferenceConfigFixture(config: AurotroneConfig) {
  const state = await createAurotroneTestState({ label: "inference-config", applyEnv: false });
  onTestFinished(() => state.cleanup());
  const io = createConfigIO({
    configPath: state.configPath,
    env: state.env,
    homedir: () => state.home,
    observe: false,
    pluginValidation: "core-only",
  });
  await state.writeConfig(config);
  const snapshot = await io.readConfigFileSnapshot();
  if (!snapshot.exists || !snapshot.valid) {
    throw new Error(`Invalid inference fixture config: ${JSON.stringify(snapshot.issues)}`);
  }
  return {
    snapshot,
    read: io.readConfigFileSnapshot,
    write: state.writeConfig,
    preview: (candidate: AurotroneConfig) =>
      io.readConfigFileSnapshotFromRaw(JSON.stringify(candidate)),
  };
}
