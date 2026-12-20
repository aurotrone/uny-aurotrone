import {
  applyAgentDefaultMediaModel,
  type AurotroneConfig,
} from "aurotrone/plugin-sdk/provider-onboard";

const FAL_DEFAULT_IMAGE_MODEL_REF = "fal/fal-ai/flux/dev";

export function applyFalConfig(cfg: AurotroneConfig): AurotroneConfig {
  return applyAgentDefaultMediaModel(cfg, "image", FAL_DEFAULT_IMAGE_MODEL_REF);
}
