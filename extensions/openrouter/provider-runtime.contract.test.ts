import { describeOpenRouterProviderRuntimeContract } from "aurotrone/plugin-sdk/provider-test-contracts";

describeOpenRouterProviderRuntimeContract(() => import("./index.js"));
