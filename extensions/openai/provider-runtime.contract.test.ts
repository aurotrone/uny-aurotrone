import { describeOpenAIProviderRuntimeContract } from "aurotrone/plugin-sdk/provider-test-contracts";
import manifest from "./aurotrone.plugin.json" with { type: "json" };

describeOpenAIProviderRuntimeContract(
  () => import("./index.js"),
  manifest.modelCatalog.providers.openai,
);
