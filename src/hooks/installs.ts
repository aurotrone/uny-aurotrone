import { expectDefined } from "@aurotrone/normalization-core";
import type { HookInstallRecord } from "../config/types.hooks.js";
import { updateConfigMachineState } from "../state/config-machine-state-write.js";
import { readConfigMachineState } from "../state/config-machine-state.js";
import { executeExistingAurotroneStateRead } from "../state/aurotrone-state-db-readonly.js";
import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db.js";

export type HookInstallUpdate = HookInstallRecord & { hookId: string };

export type HookInstallWriteReceipt = {
  hookId: string;
  previous?: HookInstallRecord;
  writtenJson: string;
  bucketExisted: boolean;
};

export function readHookInstalls(
  options: AurotroneStateDatabaseOptions = {},
): Record<string, HookInstallRecord> {
  return (
    readConfigMachineState<Record<string, HookInstallRecord>>("hooks.internal.installs", options) ??
    {}
  );
}

export async function readHookInstallsAsync(
  options: AurotroneStateDatabaseOptions = {},
): Promise<Record<string, HookInstallRecord>> {
  const result = await executeExistingAurotroneStateRead(options, {
    type: "hooks.internal.installs",
  });
  if (!result) {
    return {};
  }
  // SAFETY: The hook-install owner writes this key as Record<string, HookInstallRecord>.
  return result.row ? (JSON.parse(result.row.value_json) as Record<string, HookInstallRecord>) : {};
}

export function recordHookInstall(
  update: HookInstallUpdate,
  options: AurotroneStateDatabaseOptions = {},
): HookInstallWriteReceipt {
  const { hookId, ...record } = update;
  let receipt: HookInstallWriteReceipt | undefined;
  updateConfigMachineState<Record<string, HookInstallRecord>>(
    "hooks.internal.installs",
    (current) => {
      const previous = current && Object.hasOwn(current, hookId) ? current[hookId] : undefined;
      const written = {
        ...previous,
        ...record,
        installedAt: record.installedAt ?? new Date().toISOString(),
      };
      receipt = {
        hookId,
        previous,
        writtenJson: JSON.stringify(written),
        bucketExisted: current !== undefined,
      };
      return { ...current, [hookId]: written };
    },
    options,
  );
  return expectDefined(receipt, "hook install write receipt");
}

export function restoreHookInstallIfCurrent(
  receipt: HookInstallWriteReceipt,
  options: AurotroneStateDatabaseOptions = {},
): boolean {
  let restored = false;
  updateConfigMachineState<Record<string, HookInstallRecord>>(
    "hooks.internal.installs",
    (current) => {
      if (
        !current ||
        !Object.hasOwn(current, receipt.hookId) ||
        JSON.stringify(current[receipt.hookId]) !== receipt.writtenJson
      ) {
        return current;
      }
      const next = { ...current };
      if (receipt.previous) {
        next[receipt.hookId] = receipt.previous;
      } else {
        delete next[receipt.hookId];
      }
      restored = true;
      return !receipt.bucketExisted && Object.keys(next).length === 0 ? undefined : next;
    },
    options,
  );
  return restored;
}
