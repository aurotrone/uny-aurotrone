import type { AurotroneConfig } from "./runtime-api.js";
import { inspectTelegramAccount } from "./src/account-inspect.js";

export function inspectTelegramReadOnlyAccount(cfg: AurotroneConfig, accountId?: string | null) {
  return inspectTelegramAccount({ cfg, accountId });
}
