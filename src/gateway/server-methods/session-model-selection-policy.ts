import {
  resolveStickyModelSelectionPolicy,
  type StickyModelSelectionPolicy,
} from "../../agents/sticky-model-selection.js";
import { resolveIsConfigReadOnly } from "../../config/paths.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { ADMIN_SCOPE } from "../operator-scopes.js";

export function resolveGatewayModelSelectionPolicy(params: {
  callerScopes: readonly string[];
  cfg: AurotroneConfig;
}): StickyModelSelectionPolicy {
  return resolveStickyModelSelectionPolicy({
    canPersistConfig:
      params.callerScopes.includes(ADMIN_SCOPE) && !resolveIsConfigReadOnly(process.env),
    cfg: params.cfg,
  });
}
