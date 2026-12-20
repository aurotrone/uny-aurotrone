import { isDeepStrictEqual } from "node:util";
import { configPathAffectsReader, projectConfigReadDependencies } from "./read-dependencies.js";
import { serializeConfigResolutionFacts } from "./resolution-facts.js";
import type { AurotroneConfig } from "./types.aurotrone.js";

function withoutAgentIdentities(config: ReturnType<typeof projectConfigReadDependencies>) {
  const agents = config.agents;
  const withoutIdentity = <T extends { identity?: unknown }>({
    identity: _identity,
    ...entry
  }: T) => entry;
  return {
    ...config,
    agents: agents && {
      ...agents,
      entries:
        agents.entries &&
        Object.fromEntries(
          Object.entries(agents.entries).map(([id, entry]) => [id, withoutIdentity(entry)]),
        ),
    },
  };
}

export function runtimeSessionChangeScope(
  previous: AurotroneConfig | null,
  next: AurotroneConfig,
): "config" | "config-presentation" | "config-profiles" {
  if (
    !previous ||
    previous === next ||
    !isDeepStrictEqual(
      serializeConfigResolutionFacts(previous, (path) => configPathAffectsReader(path, "sessions")),
      serializeConfigResolutionFacts(next, (path) => configPathAffectsReader(path, "sessions")),
    )
  ) {
    return "config";
  }
  const before = projectConfigReadDependencies(previous, "sessions");
  const after = projectConfigReadDependencies(next, "sessions");
  if (isDeepStrictEqual(before, after)) {
    return "config-presentation";
  }
  return isDeepStrictEqual(withoutAgentIdentities(before), withoutAgentIdentities(after))
    ? "config-profiles"
    : "config";
}

export function runtimeSessionPublicationChangeScope(params: {
  previousRuntimeConfig: AurotroneConfig | null;
  runtimeConfig: AurotroneConfig;
  previousSourceConfig: AurotroneConfig | null;
  sourceConfig?: AurotroneConfig;
  runtimeUnchanged: boolean;
  sourceUnchanged: boolean;
  previousEditedInPlace: boolean;
}): ReturnType<typeof runtimeSessionChangeScope> {
  if (params.previousEditedInPlace) {
    return "config";
  }
  const runtimeScope = params.runtimeUnchanged
    ? "config-presentation"
    : runtimeSessionChangeScope(params.previousRuntimeConfig, params.runtimeConfig);
  const sourceScope = params.sourceUnchanged
    ? "config-presentation"
    : runtimeSessionChangeScope(
        params.previousSourceConfig ?? params.previousRuntimeConfig,
        params.sourceConfig ?? params.runtimeConfig,
      );
  if (runtimeScope === "config" || sourceScope === "config") {
    return "config";
  }
  return runtimeScope === "config-profiles" || sourceScope === "config-profiles"
    ? "config-profiles"
    : "config-presentation";
}
