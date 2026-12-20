import type { StableChannelIngressIdentityParams } from "aurotrone/plugin-sdk/channel-ingress-runtime";

export { resolveOpenProviderRuntimeGroupPolicy as resolveZaloRuntimeGroupPolicy } from "aurotrone/plugin-sdk/runtime-group-policy";

const ZALO_ALLOW_FROM_PREFIX_RE = /^(zalo|zl):/i;

function normalizeZaloAllowEntry(value: string): string {
  return value.trim().replace(ZALO_ALLOW_FROM_PREFIX_RE, "").trim().toLowerCase();
}

export const zaloIngressIdentity = {
  key: "zalo-user-id",
  authentication: "verified",
  normalize: normalizeZaloAllowEntry,
  sensitivity: "pii",
  entryIdPrefix: "zalo-entry",
} satisfies StableChannelIngressIdentityParams;
