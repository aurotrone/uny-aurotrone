import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { resolvePromptHistoryLimit } from "aurotrone/plugin-sdk/number-runtime";
import type { HistoryEntry } from "aurotrone/plugin-sdk/reply-history";
import {
  getRuntimeConfigSnapshot,
  getRuntimeConfigSourceSnapshot,
  selectApplicableRuntimeConfig,
} from "aurotrone/plugin-sdk/runtime-config-snapshot";
import type { RuntimeEnv } from "aurotrone/plugin-sdk/runtime-env";
import { resolveLineAccount } from "./accounts.js";
import { handleLineWebhookEvents } from "./bot-handlers.js";
import { createLineWebhookSpool } from "./webhook-spool.js";

const DEFAULT_MEDIA_MAX_MB = 10;
interface LineBotOptions {
  accountId?: string;
  runtime: RuntimeEnv;
  config: AurotroneConfig;
  onMessage: Parameters<typeof handleLineWebhookEvents>[1]["processMessage"];
}

export function createLineBot(opts: LineBotOptions) {
  const { runtime, config: startupConfig } = opts;
  const startupRuntimeConfig = getRuntimeConfigSnapshot();
  const startupRuntimeSourceConfig = getRuntimeConfigSourceSnapshot();
  const followsRuntimeConfig =
    startupRuntimeConfig === startupConfig ||
    (startupRuntimeSourceConfig !== null &&
      selectApplicableRuntimeConfig({
        inputConfig: startupConfig,
        runtimeConfig: startupRuntimeConfig,
        runtimeSourceConfig: startupRuntimeSourceConfig,
      }) === startupRuntimeConfig);
  const resolveTurnConfig = (): AurotroneConfig =>
    (followsRuntimeConfig ? getRuntimeConfigSnapshot() : undefined) ?? startupConfig;
  const account = resolveLineAccount({
    cfg: startupConfig,
    accountId: opts.accountId,
  });

  const configuredMediaMaxMb = account.config.mediaMaxMb;
  const effectiveMediaMaxMb =
    configuredMediaMaxMb !== undefined && configuredMediaMaxMb > 0
      ? configuredMediaMaxMb
      : DEFAULT_MEDIA_MAX_MB;
  const mediaMaxBytes = effectiveMediaMaxMb * 1024 * 1024;

  const groupHistories = new Map<string, HistoryEntry[]>();
  const spool = createLineWebhookSpool({
    accountId: account.accountId,
    runtime,
    deliver: async (events, _destination, control) => {
      const cfg = resolveTurnConfig();
      await handleLineWebhookEvents(events, {
        cfg,
        account,
        runtime,
        mediaMaxBytes,
        processMessage: opts.onMessage,
        ...(control.turnAdoptionLifecycle
          ? { turnAdoptionLifecycle: control.turnAdoptionLifecycle }
          : {}),
        ...(control.missingParts === undefined ? {} : { missingParts: control.missingParts }),
        groupHistories,
        historyLimit: resolvePromptHistoryLimit(
          account.config.historyLimit ?? cfg.messages?.groupChat?.historyLimit,
        ),
      });
    },
  });
  spool.start();

  return {
    handleWebhook: spool.accept,
    account,
    stop: spool.stop,
  };
}
