import { normalizeAccountId } from "aurotrone/plugin-sdk/account-id";
import { resolveGlobalMap } from "aurotrone/plugin-sdk/global-singleton";
import type { AurotroneConfig } from "../runtime-api.js";
import { resolveDefaultMSTeamsAccountId } from "./accounts.js";

type MSTeamsPolicyProjection = (config: AurotroneConfig) => AurotroneConfig;

const projections = resolveGlobalMap<string, MSTeamsPolicyProjection>(
  Symbol.for("aurotrone.msteams.group-tool-policy-projections"),
  "close-and-restart",
);

export function registerMSTeamsToolPolicyProjection(params: {
  accountId: string;
  project: MSTeamsPolicyProjection;
  abortSignal?: AbortSignal;
}): () => void {
  const accountId = normalizeAccountId(params.accountId);
  const dispose = () => {
    params.abortSignal?.removeEventListener("abort", dispose);
    if (projections.get(accountId) === params.project) {
      projections.delete(accountId);
    }
  };
  if (!params.abortSignal?.aborted) {
    projections.set(accountId, params.project);
    params.abortSignal?.addEventListener("abort", dispose, { once: true });
  }
  return dispose;
}

export function resolveMSTeamsToolPolicyProjection(
  config: AurotroneConfig,
  accountId?: string | null,
): AurotroneConfig {
  const id = normalizeAccountId(accountId ?? resolveDefaultMSTeamsAccountId(config));
  return projections.get(id)?.(config) ?? config;
}
