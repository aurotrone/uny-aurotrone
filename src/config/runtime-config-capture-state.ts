import { freezeJsonSnapshot } from "../shared/immutable-data.js";
import { cloneConfigWithResolutionFacts } from "./resolution-facts.js";
import { runtimeConfigPublication } from "./runtime-config-publication.js";
import type { AurotroneConfig } from "./types.aurotrone.js";

type RuntimeConfigCapture = Readonly<{
  source: AurotroneConfig;
  origin: AurotroneConfig;
  runtimeOwned: boolean;
}>;

const captures = new WeakMap<AurotroneConfig, RuntimeConfigCapture>();

export function getRuntimeConfigCapture(
  config: AurotroneConfig | undefined,
): RuntimeConfigCapture | undefined {
  return config ? captures.get(config) : undefined;
}

const publishedSources = new WeakMap<AurotroneConfig, AurotroneConfig>();

export function recordPublishedRuntimeConfigSource(
  config: AurotroneConfig,
  source: AurotroneConfig,
): void {
  publishedSources.set(config, source);
}

export function getPublishedRuntimeConfigSource(
  config: AurotroneConfig | undefined,
): AurotroneConfig | undefined {
  return config ? publishedSources.get(config) : undefined;
}

export function captureRuntimeConfigWithSource(
  config: AurotroneConfig,
  source: AurotroneConfig,
  runtimeOwner = runtimeConfigPublication.current?.config,
): AurotroneConfig {
  const clone = (value: AurotroneConfig) =>
    freezeJsonSnapshot(cloneConfigWithResolutionFacts(value));
  const captured = clone(config);
  const capturedSource = source === config ? captured : clone(source);
  captures.set(captured, {
    source: capturedSource,
    origin: config,
    runtimeOwned: config === runtimeOwner,
  });
  if (capturedSource !== captured) {
    captures.set(capturedSource, {
      source: capturedSource,
      origin: source,
      runtimeOwned: source === runtimeOwner,
    });
  }
  return captured;
}

export type CapturedRuntimeConfigRead = { config: AurotroneConfig; env: NodeJS.ProcessEnv };
