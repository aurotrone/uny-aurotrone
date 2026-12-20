import { describeAnthropicProviderRuntimeContract } from "aurotrone/plugin-sdk/provider-test-contracts";

describeAnthropicProviderRuntimeContract(() => import("./index.js"));
