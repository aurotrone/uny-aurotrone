import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import type { ChannelAccountKeyPolicy } from "../../routing/account-lookup.js";
import type { RuntimeEnv } from "../../runtime.js";
import type { ChannelSetupInput } from "./setup-input.js";

export type ChannelSetupAdapter<Input extends { name?: string } = ChannelSetupInput> = {
  accountKeyPolicy?: ChannelAccountKeyPolicy;
  configPromotion?: "preserve-root";
  resolveAccountId?: (params: { cfg: AurotroneConfig; accountId?: string; input?: Input }) => string;
  prepareAccountConfigInput?: (params: {
    cfg: AurotroneConfig;
    accountId: string;
    input: Input;
    runtime: RuntimeEnv;
  }) => Promise<Input> | Input;
  resolveBindingAccountId?: (params: {
    cfg: AurotroneConfig;
    agentId: string;
    accountId?: string;
  }) => string | undefined;
  applyAccountName?: (params: {
    cfg: AurotroneConfig;
    accountId: string;
    name?: string;
  }) => AurotroneConfig;
  applyAccountConfig: (params: {
    cfg: AurotroneConfig;
    accountId: string;
    input: Input;
  }) => AurotroneConfig;
  afterAccountConfigWritten?: (params: {
    previousCfg: AurotroneConfig;
    cfg: AurotroneConfig;
    accountId: string;
    input: Input;
    runtime: RuntimeEnv;
  }) => Promise<void> | void;
  validateInput?: (params: {
    cfg: AurotroneConfig;
    accountId: string;
    input: Input;
  }) => string | null;
  singleAccountKeysToMove?: readonly string[];
  namedAccountPromotionKeys?: readonly string[];
  resolveSingleAccountPromotionTarget?: (params: {
    channel: Record<string, unknown>;
  }) => string | undefined;
};
