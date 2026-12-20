import { createDeferred } from "../../test/helpers/promise.js";
import { createAurotroneTestState } from "../test-utils/aurotrone-test-state.js";

export function createStartupGate(afterRelease: () => void = () => {}) {
  const entered = createDeferred();
  const released = createDeferred();
  return {
    entered: entered.promise,
    release: released.resolve,
    run: async () => {
      entered.resolve();
      await released.promise;
      afterRelease();
    },
  };
}

export function createGatewayStartupTestState(
  label: string,
  env: Record<string, string | undefined> = {},
) {
  return createAurotroneTestState({
    label,
    layout: "home",
    env: {
      AUROTRONE_GATEWAY_PASSWORD: undefined,
      AUROTRONE_GATEWAY_TOKEN: undefined,
      AUROTRONE_SKIP_BROWSER_CONTROL_SERVER: "1",
      AUROTRONE_SKIP_CANVAS_HOST: "1",
      AUROTRONE_SKIP_CHANNELS: "1",
      AUROTRONE_SKIP_CRON: "1",
      AUROTRONE_SKIP_GMAIL_WATCHER: "1",
      AUROTRONE_SKIP_PROVIDERS: "1",
      AUROTRONE_TEST_MINIMAL_GATEWAY: "0",
      VITEST: "1",
      ...env,
    },
  });
}

export function gatewayStartupTestOptions(token: string) {
  return {
    auth: { mode: "token" as const, token },
    bind: "loopback" as const,
    controlUiEnabled: false,
    sidecarStartup: "defer" as const,
  };
}

export function gatewayStartupTestConfig(port: number, token: string) {
  return { port, auth: { mode: "token" as const, token }, controlUi: { enabled: false } };
}
