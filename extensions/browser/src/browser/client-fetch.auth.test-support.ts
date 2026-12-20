import { vi } from "vitest";

const authMocks = vi.hoisted(() => ({
  loadConfig: vi.fn(() => ({})),
  resolveBrowserControlAuth: vi.fn(() => ({})),
  getBridgeAuthForPort: vi.fn(() => undefined),
}));

vi.mock("aurotrone/plugin-sdk/runtime-config-snapshot", async () => {
  const actual = await vi.importActual<
    typeof import("aurotrone/plugin-sdk/runtime-config-snapshot")
  >("aurotrone/plugin-sdk/runtime-config-snapshot");
  return { ...actual, readRuntimeConfig: authMocks.loadConfig, loadConfig: authMocks.loadConfig };
});
vi.mock("./control-auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./control-auth.js")>()),
  resolveBrowserControlAuth: authMocks.resolveBrowserControlAuth,
}));
vi.mock("./bridge-auth-registry.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bridge-auth-registry.js")>()),
  getBridgeAuthForPort: authMocks.getBridgeAuthForPort,
}));
