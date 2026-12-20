import { resolveProviderIdForAuth } from "aurotrone/plugin-sdk/provider-auth-aliases";
import { createCodexAppServerConfig } from "./config-options.js";

export const {
  resolveCodexAppServerRuntimeOptions,
  resolveCodexSupervisionAppServerRuntimeOptions,
} = createCodexAppServerConfig({ resolveProviderIdForAuth });

export {
  codexAppServerStartOptionsKey,
  codexSandboxPolicyForTurn,
  resolveCodexAppServerHomeScope,
  resolveCodexAppServerRequestTimeoutMs,
  resolveCodexAppServerStartOptionsForAgent,
  resolveCodexComputerUseConfig,
} from "./config-options.js";
