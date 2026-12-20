import type { HookConfig } from "../config/types.hooks.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { HookPolicyEntry, HookSource } from "./types.js";

export type HookEnableStateReason = "disabled in config" | "workspace hook (disabled by default)";

type HookEnableState = {
  enabled: boolean;
  reason?: HookEnableStateReason;
};

type HookResolutionCollision<T> = {
  name: string;
  kept: T;
  ignored: T;
};

const HOOK_SOURCE_PRECEDENCE: Record<HookSource, number> = {
  "aurotrone-bundled": 10,
  "aurotrone-plugin": 20,
  "aurotrone-managed": 30,
  "aurotrone-workspace": 40,
};

export function resolveHookConfig(
  config: AurotroneConfig | undefined,
  hookKey: string,
): HookConfig | undefined {
  return config?.hooks?.internal?.entries?.[hookKey];
}

export function resolveHookEnableState(params: {
  entry: HookPolicyEntry;
  hookConfig?: HookConfig;
}): HookEnableState {
  const { entry, hookConfig } = params;

  if (entry.hook.source === "aurotrone-plugin") {
    return { enabled: true };
  }
  if (hookConfig?.enabled === false) {
    return { enabled: false, reason: "disabled in config" };
  }

  if (entry.hook.source === "aurotrone-workspace" && hookConfig?.enabled !== true) {
    return { enabled: false, reason: "workspace hook (disabled by default)" };
  }

  return { enabled: true };
}

export function resolveHookEntries<T extends HookPolicyEntry>(
  entries: T[],
  opts?: {
    onCollisionIgnored?: (collision: HookResolutionCollision<T>) => void;
  },
): T[] {
  const ordered = entries.toSorted(
    (a, b) => HOOK_SOURCE_PRECEDENCE[a.hook.source] - HOOK_SOURCE_PRECEDENCE[b.hook.source],
  );

  const merged = new Map<string, T>();
  for (const entry of ordered) {
    const existing = merged.get(entry.hook.name);
    if (!existing) {
      merged.set(entry.hook.name, entry);
      continue;
    }
    const sameSource = entry.hook.source === existing.hook.source;
    if (
      entry.hook.source === "aurotrone-workspace"
        ? sameSource
        : !sameSource || entry.hook.source === "aurotrone-managed"
    ) {
      merged.set(entry.hook.name, entry);
      continue;
    }
    opts?.onCollisionIgnored?.({
      name: entry.hook.name,
      kept: existing,
      ignored: entry,
    });
  }

  return Array.from(merged.values());
}
