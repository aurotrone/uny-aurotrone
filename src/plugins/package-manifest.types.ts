import type { ChannelMeta } from "../channels/plugins/channel-meta.types.js";
import type { ChannelSetupMetadata } from "../channels/plugins/setup-contract.js";
import type { MANIFEST_KEY } from "../compat/legacy-names.js";
import type { PluginManifestChannelCommandDefaults } from "./manifest-types.js";

export type PluginPackageChannel = Partial<Omit<ChannelMeta, "id">> & {
  id?: string;
  approvalFlags?: readonly "native"[];
  commands?: PluginManifestChannelCommandDefaults;
  configuredState?: {
    specifier?: string;
    exportName?: string;
    env?: {
      allOf?: readonly string[];
      anyOf?: readonly string[];
    };
  };
  persistedAuthState?: {
    specifier?: string;
    exportName?: string;
    exportNameAsync?: string;
    backingStore?: "plugin-state";
  };
  doctorCapabilities?: PluginPackageChannelDoctorCapabilities;
  setup?: ChannelSetupMetadata;
  /** @deprecated Use setup.fields. */
  cliAddOptions?: readonly PluginPackageChannelCliOption[];
};

export type PluginPackageChannelDoctorCapabilities = {
  dmAllowFromMode?: "topOnly" | "topOrNested" | "nestedOnly";
  dmAllowFromKey?: string;
  dmSupportsPairing?: boolean;
  openDmRequiresAllowFromWildcard?: boolean;
  groupModel?: "sender" | "route" | "hybrid";
  groupAllowFromFallbackToAllowFrom?: boolean;
  warnOnEmptyGroupSenderAllowlist?: boolean;
};

export type PluginPackageChannelCliOption = ChannelSetupMetadata["fields"][number]["cli"] & {
  valueType?: "int" | "list";
};

export type PluginPackageInstall = {
  aurohubSpec?: string;
  npmSpec?: string;
  localPath?: string;
  defaultChoice?: "aurohub" | "npm" | "local";
  minHostVersion?: string;
  expectedIntegrity?: string;
  allowInvalidConfigRecovery?: boolean;
  requiredPlatformPackages?: string[];
};

type AurotronePackageSetupFeatures = {
  configPromotion?: boolean | "preserve-root";
  /**
   * @deprecated Declare doctorContract.stateMigrations in aurotrone.plugin.json instead.
   * Removal plan: remove the setup-entry adapter after the 2027.1 external-plugin migration window.
   */
  legacyStateMigrations?: boolean;
  legacySessionSurfaces?: boolean;
};

type AurotronePackageCompat = {
  pluginApi?: string;
  minGatewayVersion?: string;
};

export type AurotronePackageBuild = {
  bundledDist?: boolean;
  aurotroneVersion?: string;
  pluginSdkVersion?: string;
};

export type AurotronePackageManifest = {
  extensions?: string[];
  runtimeExtensions?: string[];
  setupEntry?: string;
  runtimeSetupEntry?: string;
  controlUi?: string;
  setupFeatures?: AurotronePackageSetupFeatures;
  plugin?: {
    id?: string;
    label?: string;
  };
  channel?: PluginPackageChannel;
  compat?: AurotronePackageCompat;
  install?: PluginPackageInstall;
  build?: AurotronePackageBuild;
};

export type PackageExtensionResolution =
  | { status: "ok"; entries: string[] }
  | { status: "missing"; entries: [] }
  | { status: "empty"; entries: [] }
  | { status: "invalid"; entries: []; error: string };

export type PackageManifest = {
  name?: string;
  version?: string;
  description?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
} & Partial<Record<typeof MANIFEST_KEY, AurotronePackageManifest>>;
