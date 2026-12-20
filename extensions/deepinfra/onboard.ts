import {
  createAliasOnlyPresetAppliers,
  type AurotroneConfig,
} from "aurotrone/plugin-sdk/provider-onboard";
import { DEEPINFRA_DEFAULT_MODEL_REF } from "./provider-static-catalog.js";

export function applyDeepInfraConfig(
  cfg: AurotroneConfig,
  modelRef: string = DEEPINFRA_DEFAULT_MODEL_REF,
): AurotroneConfig {
  return createAliasOnlyPresetAppliers({ modelRef, alias: "DeepInfra" }).applyConfig(cfg);
}
