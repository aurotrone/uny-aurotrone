import { describeZAIProviderRuntimeContract } from "aurotrone/plugin-sdk/provider-test-contracts";

describeZAIProviderRuntimeContract(() => import("./index.js"));
