export const CONTROL_UI_PLUGIN_AUTH_GRANT_TTL_MS = 5 * 60 * 1000;

export const CONTROL_UI_PLUGIN_AUTH_PROBE_QUERY = "__aurotrone_plugin_frame_auth_probe";

export const CONTROL_UI_PLUGIN_AUTH_PROBE_ORIGIN_QUERY = "__aurotrone_plugin_frame_auth_origin";

export const CONTROL_UI_PLUGIN_AUTH_PROBE_MESSAGE = "aurotrone-plugin-frame-auth-probe";

export function resolveControlUiPluginTabPathname(path: string): string | undefined {
  const baseUrl = "http://aurotrone.invalid";
  const tabUrl = URL.parse(path, baseUrl);
  return tabUrl?.origin === baseUrl ? tabUrl.pathname : undefined;
}
