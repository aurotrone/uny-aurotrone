import type { MarkdownTableMode } from "./types.base.js";
import type { AurotroneConfig } from "./types.aurotrone.js";

export type ResolveMarkdownTableModeParams = {
  cfg?: Partial<AurotroneConfig>;
  channel?: string | null;
  accountId?: string | null;
  supportsBlockTables?: boolean;
};

export type ResolveMarkdownTableMode = (
  params: ResolveMarkdownTableModeParams,
) => MarkdownTableMode;
