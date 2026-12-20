import { isDeepStrictEqual } from "node:util";
import { runtimeConfigPublication } from "../config/runtime-config-publication.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { createAuthorizationFactReporter } from "../logging/authorization-facts.js";
import { SessionMutationFactsUnavailableError } from "./session-sharing-incognito.js";
import { readSessionRoutingFacts, type SessionRoutingTarget } from "./session-store-key.js";

export function captureSessionMutationRouting(
  cfg: AurotroneConfig,
  changed: () => Error = () => new SessionMutationFactsUnavailableError(),
  targets?: readonly SessionRoutingTarget[],
) {
  const capturedTargets = targets?.length
    ? targets.map(({ sessionKey, agentId, preserveQualifiedAddress }) => ({
        sessionKey,
        agentId,
        preserveQualifiedAddress,
      }))
    : undefined;
  const route = readSessionRoutingFacts(cfg, capturedTargets);
  const reportChangedFacts = createAuthorizationFactReporter();
  let publication = runtimeConfigPublication.current;
  if (publication?.config !== cfg) {
    publication = undefined;
  }
  return (current: AurotroneConfig) => {
    const next = runtimeConfigPublication.current;
    if (next && next.config === current && next.revision === publication?.revision) {
      return;
    }
    const currentRoute = readSessionRoutingFacts(current, capturedTargets);
    if (!isDeepStrictEqual(currentRoute, route)) {
      reportChangedFacts("routing", {
        publicationState: "committed",
        before: route,
        after: currentRoute,
      });
      throw changed();
    }
    publication = next?.config === current ? next : undefined;
  };
}
