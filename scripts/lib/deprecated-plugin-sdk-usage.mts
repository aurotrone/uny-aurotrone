import deprecatedPublicPluginSdkSubpaths from "./plugin-sdk-deprecated-public-subpaths.json" with { type: "json" };

type BannedInternalPluginSdkFacadeModule = {
  modulePath: string;
  canonical: string;
  allowedImporters?: string[];
};

export function buildDeprecatedPluginSdkModuleSpecifiers(
  deprecatedSubpaths: string[] = deprecatedPublicPluginSdkSubpaths,
) {
  const unscoped = deprecatedSubpaths.map((subpath) => `aurotrone/plugin-sdk/${subpath}`);
  return [...new Set(unscoped.flatMap((specifier) => [specifier, `@${specifier}`]))].toSorted(
    (a, b) => a.localeCompare(b),
  );
}

export const BANNED_INTERNAL_PLUGIN_SDK_FACADE_MODULES: BannedInternalPluginSdkFacadeModule[] = [
  {
    modulePath: "src/plugin-sdk/channel-message",
    canonical: "aurotrone/plugin-sdk/channel-outbound",
  },
  {
    modulePath: "src/plugin-sdk/channel-reply-pipeline",
    canonical: "aurotrone/plugin-sdk/channel-outbound",
  },
  {
    modulePath: "src/plugin-sdk/inbound-reply-dispatch",
    canonical: "aurotrone/plugin-sdk/channel-inbound",
  },
  {
    modulePath: "src/plugin-sdk/inbound-envelope",
    canonical: "aurotrone/plugin-sdk/channel-inbound",
  },
];
