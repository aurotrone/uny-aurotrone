import { createAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import type { GatewayServerOptions } from "./server-public.js";

export async function createStartupTestState(
  label: string,
  env: Record<string, string | undefined> = {
    AUROTRONE_GATEWAY_PASSWORD: undefined,
    AUROTRONE_GATEWAY_TOKEN: undefined,
  },
) {
  const state = await createAurotroneTestState({
    label,
    layout: "home",
    env: {
      AUROTRONE_SKIP_BROWSER_CONTROL_SERVER: "1",
      AUROTRONE_SKIP_CANVAS_HOST: "1",
      AUROTRONE_SKIP_CHANNELS: "1",
      AUROTRONE_SKIP_CRON: "1",
      AUROTRONE_SKIP_GMAIL_WATCHER: "1",
      AUROTRONE_SKIP_PROVIDERS: "1",
      AUROTRONE_TEST_MINIMAL_GATEWAY: "1",
      VITEST: "1",
      ...env,
    },
  });
  return Object.assign(state, { [Symbol.asyncDispose]: state.cleanup });
}

export function gatewayStartupOptions(token: string): GatewayServerOptions {
  return {
    auth: { mode: "token", token },
    bind: "loopback",
    controlUiEnabled: false,
    sidecarStartup: "defer",
  };
}
