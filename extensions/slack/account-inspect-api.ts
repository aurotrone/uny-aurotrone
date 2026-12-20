import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { inspectSlackAccount } from "./src/account-inspect.js";

export function inspectSlackReadOnlyAccount(cfg: AurotroneConfig, accountId?: string | null) {
  return inspectSlackAccount({ cfg, accountId });
}
