import { describeGithubCopilotProviderRuntimeContract } from "aurotrone/plugin-sdk/provider-test-contracts";
import manifest from "./aurotrone.plugin.json" with { type: "json" };

describeGithubCopilotProviderRuntimeContract(
  () => import("./index.js"),
  manifest.modelCatalog.providers["github-copilot"],
);
