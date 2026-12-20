import type { DmPolicy } from "../../config/types.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import type { RuntimeEnv } from "../../runtime.js";
import type { WizardPrompter } from "../../wizard/prompts.js";
import type { ChannelOwnedSetupContract } from "./setup-contract.js";
import type { ChannelAccessPolicy } from "./setup-group-access.js";
import type { ChannelConfigAdapter, ChannelSetupAdapter } from "./types.adapters.js";
import type { ChannelCapabilities, ChannelId, ChannelMeta } from "./types.core.js";

export type ChannelSetupPlugin = {
  id: ChannelId;
  meta: ChannelMeta;
  capabilities: ChannelCapabilities;
  config: ChannelConfigAdapter<unknown>;
  setupContract?: ChannelOwnedSetupContract;
  /** @deprecated Use setupContract for new plugins. */
  setup?: ChannelSetupAdapter;
  setupWizard?: ChannelSetupWizard | ChannelSetupWizardAdapter;
};

export type ChannelSetupWizardStatus = {
  configuredLabel: string;
  unconfiguredLabel: string;
  configuredHint?: string;
  unconfiguredHint?: string;
  configuredScore?: number;
  unconfiguredScore?: number;
  resolveConfigured: (params: {
    cfg: AurotroneConfig;
    accountId?: string;
  }) => boolean | Promise<boolean>;
  resolveStatusLines?: (params: {
    cfg: AurotroneConfig;
    accountId?: string;
    configured: boolean;
  }) => string[] | Promise<string[]>;
  resolveSelectionHint?: (
    params: Parameters<NonNullable<ChannelSetupWizardStatus["resolveStatusLines"]>>[0],
  ) => string | undefined | Promise<string | undefined>;
  resolveQuickstartScore?: (
    params: Parameters<NonNullable<ChannelSetupWizardStatus["resolveStatusLines"]>>[0],
  ) => number | undefined | Promise<number | undefined>;
};

type ChannelSetupWizardCredentialState = {
  accountConfigured: boolean;
  hasConfiguredValue: boolean;
  resolvedValue?: string;
  envValue?: string;
};

export type ChannelSetupWizardCredentialValues = Partial<Record<string, string>>;

type ChannelSetupWizardAccountContext = {
  cfg: AurotroneConfig;
  accountId: string;
};

type ChannelSetupWizardStepContext = ChannelSetupWizardAccountContext & {
  credentialValues: ChannelSetupWizardCredentialValues;
};

type ChannelSetupWizardNote = {
  title: string;
  lines: string[];
  shouldShow?: (params: ChannelSetupWizardStepContext) => boolean | Promise<boolean>;
};

type ChannelSetupWizardEnvShortcut = {
  prompt: string;
  preferredEnvVar?: string;
  isAvailable: (params: ChannelSetupWizardAccountContext) => boolean;
  apply: (params: ChannelSetupWizardAccountContext) => AurotroneConfig | Promise<AurotroneConfig>;
};

export type ChannelSetupWizardCredential = {
  inputKey: string;
  providerHint: string;
  credentialLabel: string;
  preferredEnvVar?: string;
  helpTitle?: string;
  helpLines?: string[];
  envPrompt: string;
  keepPrompt: string;
  inputPrompt: string;
  allowEnv?: (params: ChannelSetupWizardAccountContext) => boolean;
  inspect: (params: ChannelSetupWizardAccountContext) => ChannelSetupWizardCredentialState;
  shouldPrompt?: (
    params: ChannelSetupWizardStepContext & {
      currentValue?: string;
      state: ChannelSetupWizardCredentialState;
    },
  ) => boolean | Promise<boolean>;
  applyUseEnv?: ChannelSetupWizardEnvShortcut["apply"];
  applySet?: (
    params: ChannelSetupWizardStepContext & {
      value: unknown;
      resolvedValue: string;
    },
  ) => AurotroneConfig | Promise<AurotroneConfig>;
};

export type ChannelSetupWizardTextInput = {
  inputKey: string;
  message: string;
  placeholder?: string;
  sensitive?: boolean;
  required?: boolean;
  applyEmptyValue?: boolean;
  helpTitle?: string;
  helpLines?: string[];
  confirmCurrentValue?: boolean;
  keepPrompt?: string | ((value: string) => string);
  currentValue?: (
    params: ChannelSetupWizardStepContext,
  ) => string | undefined | Promise<string | undefined>;
  initialValue?: NonNullable<ChannelSetupWizardTextInput["currentValue"]>;
  shouldPrompt?: (
    params: ChannelSetupWizardStepContext & {
      currentValue?: string;
    },
  ) => boolean | Promise<boolean>;
  applyCurrentValue?: boolean;
  validate?: (params: ChannelSetupWizardStepContext & { value: string }) => string | undefined;
  normalizeValue?: (params: ChannelSetupWizardStepContext & { value: string }) => string;
  applySet?: (
    params: ChannelSetupWizardAccountContext & {
      value: string;
    },
  ) => AurotroneConfig | Promise<AurotroneConfig>;
};

export type ChannelSetupWizardAllowFromEntry = {
  input: string;
  resolved: boolean;
  id: string | null;
};

type ChannelSetupWizardHookContext = ChannelSetupWizardStepContext & {
  runtime: ChannelSetupConfigureContext["runtime"];
  prompter: WizardPrompter;
  options?: ChannelSetupConfigureContext["options"];
};

type ChannelSetupWizardHookResult = {
  cfg?: AurotroneConfig;
  credentialValues?: ChannelSetupWizardCredentialValues;
} | void;

export type ChannelSetupWizard = {
  channel: string;
  status: ChannelSetupWizardStatus;
  introNote?: ChannelSetupWizardNote;
  envShortcut?: ChannelSetupWizardEnvShortcut;
  resolveAccountIdForConfigure?: (params: {
    cfg: AurotroneConfig;
    prompter: WizardPrompter;
    options?: ChannelSetupConfigureContext["options"];
    accountOverride?: string;
    shouldPromptAccountIds: boolean;
    listAccountIds: ChannelSetupPlugin["config"]["listAccountIds"];
    defaultAccountId: string;
  }) => string | Promise<string>;
  resolveShouldPromptAccountIds?: (params: {
    cfg: AurotroneConfig;
    options?: ChannelSetupConfigureContext["options"];
    shouldPromptAccountIds: boolean;
  }) => boolean;
  prepare?: (
    params: ChannelSetupWizardHookContext,
  ) => ChannelSetupWizardHookResult | Promise<ChannelSetupWizardHookResult>;
  stepOrder?: "credentials-first" | "text-first";
  credentials: ChannelSetupWizardCredential[];
  textInputs?: ChannelSetupWizardTextInput[];
  finalize?: (
    params: ChannelSetupWizardHookContext & {
      forceAllowFrom: boolean;
    },
  ) => ChannelSetupWizardHookResult | Promise<ChannelSetupWizardHookResult>;
  completionNote?: ChannelSetupWizardNote;
  dmPolicy?: ChannelSetupDmPolicy;
  allowFrom?: {
    helpTitle?: string;
    helpLines?: string[];
    credentialInputKey?: string;
    message: string;
    placeholder: string;
    invalidWithoutCredentialNote: string;
    parseInputs?: (raw: string) => string[];
    parseId: (raw: string) => string | null;
    resolveEntries: (
      params: ChannelSetupWizardStepContext & {
        entries: string[];
      },
    ) => Promise<ChannelSetupWizardAllowFromEntry[]>;
    apply: (
      params: ChannelSetupWizardAccountContext & {
        allowFrom: string[];
      },
    ) => AurotroneConfig | Promise<AurotroneConfig>;
  };
  groupAccess?: {
    label: string;
    placeholder: string;
    helpTitle?: string;
    helpLines?: string[];
    skipAllowlistEntries?: boolean;
    currentPolicy: (params: ChannelSetupWizardAccountContext) => ChannelAccessPolicy;
    currentEntries: (params: ChannelSetupWizardAccountContext) => string[];
    updatePrompt: (params: ChannelSetupWizardAccountContext) => boolean;
    setPolicy: (
      params: ChannelSetupWizardAccountContext & {
        policy: ChannelAccessPolicy;
      },
    ) => AurotroneConfig;
    resolveAllowlist?: (
      params: ChannelSetupWizardStepContext & {
        entries: string[];
        prompter: Pick<WizardPrompter, "note">;
      },
    ) => Promise<unknown>;
    applyAllowlist?: (
      params: ChannelSetupWizardAccountContext & {
        resolved: unknown;
      },
    ) => AurotroneConfig;
  };
  disable?: (cfg: AurotroneConfig) => AurotroneConfig;
  onAccountRecorded?: ChannelSetupWizardAdapter["onAccountRecorded"];
};

export type SetupChannelsOptions = {
  workspaceDir?: string;
  allowDisable?: boolean;
  allowIMessageInstall?: boolean;
  allowSignalInstall?: boolean;
  beforePersistentEffect?: () => Promise<void>;
  assertPersistentEffectCurrent?: () => void;
  onSelection?: (selection: ChannelId[]) => void;
  onPostWriteHook?: (hook: ChannelOnboardingPostWriteHook) => void;
  accountIds?: Partial<Record<ChannelId, string>>;
  onAccountId?: (channel: ChannelId, accountId: string) => void;
  onResolvedPlugin?: (channel: ChannelId, plugin: ChannelSetupPlugin) => void;
  promptAccountIds?: boolean;
  forceAllowFromChannels?: ChannelId[];
  deferStatusUntilSelection?: boolean;
  deferDeviceLinkToClient?: boolean;
  skipStatusNote?: boolean;
  skipDmPolicyPrompt?: boolean;
  skipConfirm?: boolean;
  quickstartDefaults?: boolean;
  initialSelection?: ChannelId[];
  finishAfterInitialSelection?: boolean;
  secretInputMode?: "plaintext" | "ref";
  operatorProfile?: {
    label: string;
    onLink: (identity: { channelId: string; accountId: string; senderId: string }) => void;
  };
};

export type PromptAccountIdParams = {
  cfg: AurotroneConfig;
  prompter: WizardPrompter;
  label: string;
  currentId?: string;
  listAccountIds: (cfg: AurotroneConfig) => string[];
  defaultAccountId: string;
};

export type PromptAccountId = (params: PromptAccountIdParams) => Promise<string>;

export type ChannelSetupStatus = {
  channel: ChannelId;
  configured: boolean;
  statusLines: string[];
  selectionHint?: string;
  quickstartScore?: number;
};

export type ChannelSetupStatusContext = {
  cfg: AurotroneConfig;
  options?: SetupChannelsOptions;
  accountOverrides: Partial<Record<ChannelId, string>>;
};

type ChannelSetupConfigureContext = ChannelSetupStatusContext & {
  runtime: RuntimeEnv;
  prompter: WizardPrompter;
  shouldPromptAccountIds: boolean;
  forceAllowFrom: boolean;
};

export type ChannelOnboardingPostWriteHook = {
  channel: ChannelId;
  accountId: string;
  run: (ctx: { cfg: AurotroneConfig; runtime: RuntimeEnv }) => Promise<void> | void;
};

export type ChannelSetupResult =
  | {
      cfg: AurotroneConfig;
      accountId?: string;
      completion?: "configured";
    }
  | {
      cfg: AurotroneConfig;
      completion: "paused";
      accountId?: never;
    };

export type ChannelSetupConfiguredResult = ChannelSetupResult | "skip";

export type ChannelSetupDmPolicy = {
  label: string;
  channel: ChannelId;
  policyKey: string;
  allowFromKey: string;
  resolveConfigKeys?: (
    cfg: AurotroneConfig,
    accountId?: string,
  ) => { policyKey: string; allowFromKey: string };
  getCurrent: (cfg: AurotroneConfig, accountId?: string) => DmPolicy;
  setPolicy: (cfg: AurotroneConfig, policy: DmPolicy, accountId?: string) => AurotroneConfig;
  promptAllowFrom?: (params: {
    cfg: AurotroneConfig;
    prompter: WizardPrompter;
    accountId?: string;
  }) => Promise<AurotroneConfig>;
};

export type ChannelSetupWizardAdapter = {
  channel: ChannelId;
  getStatus: (ctx: ChannelSetupStatusContext) => Promise<ChannelSetupStatus>;
  configure: (ctx: ChannelSetupConfigureContext) => Promise<ChannelSetupResult>;
  configureInteractive?: (
    ctx: ChannelSetupConfigureContext & {
      configured: boolean;
      label: string;
    },
  ) => Promise<ChannelSetupConfiguredResult>;
  configureWhenConfigured?: NonNullable<ChannelSetupWizardAdapter["configureInteractive"]>;
  afterConfigWritten?: (
    ctx: ChannelSetupWizardAccountContext & {
      previousCfg: AurotroneConfig;
      runtime: RuntimeEnv;
    },
  ) => Promise<void> | void;
  dmPolicy?: ChannelSetupDmPolicy;
  onAccountRecorded?: (accountId: string, options?: SetupChannelsOptions) => void;
  disable?: (cfg: AurotroneConfig) => AurotroneConfig;
};
