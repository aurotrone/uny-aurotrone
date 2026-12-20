export const TSDOWN_PACKAGE_CONFIG_GROUP = "aurotrone-packages";
export const TSDOWN_UNIFIED_CONFIG_GROUP = "aurotrone-unified";
export const TSDOWN_UNIFIED_DTS_CONFIG_GROUPS = ["aurotrone-dts"] as const;
export const TSDOWN_PLUGIN_SDK_DTS_CONFIG_GROUPS = ["aurotrone-dts-plugin-sdk"] as const;
export const TSDOWN_DECLARATION_CONFIG_GROUPS = [
  ...TSDOWN_UNIFIED_DTS_CONFIG_GROUPS,
  ...TSDOWN_PLUGIN_SDK_DTS_CONFIG_GROUPS,
] as const;
