import type { AurotroneConfig } from "../../config/types.js";

export type DirectoryConfigParams = {
  cfg: AurotroneConfig;
  accountId?: string | null;
  query?: string | null;
  limit?: number | null;
};
