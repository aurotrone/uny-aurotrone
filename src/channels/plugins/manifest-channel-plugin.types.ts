import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import type { ChannelConfigSchema } from "./types.config.js";

type ManifestChannelAccount = {
  accountId: string;
  name?: string;
  config: Record<string, unknown>;
};

export type ManifestChannelPlugin = {
  id: string;
  meta: {
    id: string;
    label: string;
    selectionLabel: string;
    detailLabel?: string;
    systemImage?: string;
    docsPath: string;
    blurb: string;
    preferOver?: readonly string[];
  };
  capabilities: { chatTypes: ["direct"] };
  commands?: {
    nativeCommandsAutoEnabled?: boolean;
    nativeSkillsAutoEnabled?: boolean;
  };
  configSchema?: ChannelConfigSchema;
  config: {
    listAccountIds: (cfg: AurotroneConfig) => string[];
    defaultAccountId: (cfg: AurotroneConfig) => string;
    resolveAccount: (cfg: AurotroneConfig, accountId?: string | null) => ManifestChannelAccount;
    isEnabled: (account: ManifestChannelAccount, cfg: AurotroneConfig) => boolean;
    isConfigured: (account: ManifestChannelAccount, cfg: AurotroneConfig) => boolean;
    hasConfiguredState: (params: { cfg: AurotroneConfig; env?: NodeJS.ProcessEnv }) => boolean;
  };
};
