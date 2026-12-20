import { describeGoogleProviderRuntimeContract } from "aurotrone/plugin-sdk/provider-test-contracts";

describeGoogleProviderRuntimeContract(() => import("./index.js"));
