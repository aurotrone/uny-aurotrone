import type { ResolvedProviderAuth } from "../agents/model-auth-runtime-shared.js";
import type { ModelCatalogEntry } from "../agents/model-catalog.types.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { Model } from "../llm/types.js";
import type { DecisionExecutionContext } from "./execution-types.js";
import type { DecisionReasoning } from "./input-types.js";

export type DecisionProviderContextV2 = DecisionExecutionContext & {
  readonly model: Omit<ModelCatalogEntry, "api"> & Partial<Pick<Model, "api" | "headers">>;
  readonly config: AurotroneConfig;
  readonly agentId?: string;
  readonly workspaceDir?: string;
  readonly auth: Readonly<Pick<ResolvedProviderAuth, "apiKey" | "mode" | "profileId">>;
  readonly reasoning?: DecisionReasoning;
};
