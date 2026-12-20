import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { inspectDiscordAccount } from "./src/account-inspect.js";

export function inspectDiscordReadOnlyAccount(cfg: AurotroneConfig, accountId?: string | null) {
  return inspectDiscordAccount({ cfg, accountId });
}
