import { describeSglangProviderDiscoveryContract } from "aurotrone/plugin-sdk/provider-test-contracts";

describeSglangProviderDiscoveryContract({
  load: () => import("./index.js"),
});
