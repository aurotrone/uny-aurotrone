import type { ModelProviderConfig } from "../config/types.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";

export type ProviderNormalizeConfigContext = {
  provider: string;
  providerConfig: ModelProviderConfig;
};

export type ProviderResolveConfigApiKeyContext = {
  provider: string;
  env: NodeJS.ProcessEnv;
};

export type ProviderApplyConfigDefaultsContext = {
  provider: string;
  config: AurotroneConfig;
  env: NodeJS.ProcessEnv;
};
