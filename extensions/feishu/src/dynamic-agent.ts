import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveChannelConfigWrites } from "aurotrone/plugin-sdk/channel-config-writes";
import { sha256Hex } from "aurotrone/plugin-sdk/node-crypto-runtime";
import { normalizeAccountId, resolveAgentRoute } from "aurotrone/plugin-sdk/routing";
import type { AurotroneConfig, PluginRuntime } from "../runtime-api.js";
import { resolveFeishuAccount } from "./accounts.js";
import type { DynamicAgentCreationConfig } from "./types.js";

type DynamicAgentMutationResult = {
  created: boolean;
};

class DynamicAgentMutationSkipped extends Error {
  constructor(readonly cfg: AurotroneConfig) {
    super("dynamic agent mutation skipped");
  }
}

function hasDefaultDirectRoute(
  cfg: AurotroneConfig,
  accountId: string,
  senderOpenId: string,
): boolean {
  return (
    resolveAgentRoute({
      cfg,
      channel: "feishu",
      accountId,
      peer: { kind: "direct", id: senderOpenId },
    }).matchedBy === "default"
  );
}

function resolveDynamicAgentConfig(
  cfg: AurotroneConfig,
  accountId: string,
): DynamicAgentCreationConfig | undefined {
  return resolveFeishuAccount({ cfg, accountId }).config.dynamicAgentCreation;
}

function isAtDynamicAgentLimit(
  cfg: AurotroneConfig,
  dynamicCfg: DynamicAgentCreationConfig,
): boolean {
  if (dynamicCfg.maxAgents === undefined) {
    return false;
  }
  const feishuAgentCount = Object.keys(cfg.agents?.entries ?? {}).filter((id) =>
    id.startsWith("feishu-"),
  ).length;
  return feishuAgentCount >= dynamicCfg.maxAgents;
}

function resolveDynamicAgentId(accountId: string, senderOpenId: string): string {
  if (accountId === "default") {
    return `feishu-${senderOpenId}`;
  }
  const identityDigest = sha256Hex(`${accountId}\0${senderOpenId}`).slice(0, 32);
  return `feishu-${accountId.slice(0, 12)}-${identityDigest}`;
}

export async function maybeCreateDynamicAgent(params: {
  cfg: AurotroneConfig;
  runtime: PluginRuntime;
  accountId: string;
  senderOpenId: string;
  canCreateForConfig: (cfg: AurotroneConfig) => Promise<boolean>;
  log: (msg: string) => void;
}) {
  const { cfg, runtime, senderOpenId, canCreateForConfig, log } = params;
  const accountId = normalizeAccountId(params.accountId);

  if (!hasDefaultDirectRoute(cfg, accountId, senderOpenId)) {
    return { created: false, updatedCfg: cfg };
  }

  const currentCfg = runtime.config.current() as AurotroneConfig;
  if (!hasDefaultDirectRoute(currentCfg, accountId, senderOpenId)) {
    return { created: false, updatedCfg: currentCfg };
  }

  const currentDynamicCfg = resolveDynamicAgentConfig(currentCfg, accountId);
  if (!currentDynamicCfg?.enabled) {
    return { created: false, updatedCfg: currentCfg };
  }
  if (!resolveChannelConfigWrites({ cfg: currentCfg, channelId: "feishu", accountId })) {
    log(`feishu: config writes disabled, not creating agent for ${senderOpenId}`);
    return { created: false, updatedCfg: currentCfg };
  }
  const agentId = resolveDynamicAgentId(accountId, senderOpenId);
  const currentAgentExists = Object.hasOwn(currentCfg.agents?.entries ?? {}, agentId);
  if (!currentAgentExists && isAtDynamicAgentLimit(currentCfg, currentDynamicCfg)) {
    log(
      `feishu: maxAgents limit (${currentDynamicCfg.maxAgents}) reached, not creating agent for ${senderOpenId}`,
    );
    return { created: false, updatedCfg: currentCfg };
  }
  if (!(await canCreateForConfig(currentCfg))) {
    return { created: false, updatedCfg: currentCfg };
  }

  let skippedCfg: AurotroneConfig | undefined;
  const committed = await runtime.config
    .mutateConfigFile<DynamicAgentMutationResult>({
      base: "runtime",
      afterWrite: { mode: "auto" },
      mutate: async (draft) => {
        if (!hasDefaultDirectRoute(draft, accountId, senderOpenId)) {
          throw new DynamicAgentMutationSkipped(draft);
        }

        const dynamicCfg = resolveDynamicAgentConfig(draft, accountId);
        if (
          !dynamicCfg?.enabled ||
          !resolveChannelConfigWrites({ cfg: draft, channelId: "feishu", accountId })
        ) {
          throw new DynamicAgentMutationSkipped(draft);
        }
        const agentExists = Object.hasOwn(draft.agents?.entries ?? {}, agentId);
        if (!agentExists && isAtDynamicAgentLimit(draft, dynamicCfg)) {
          log(
            `feishu: maxAgents limit (${dynamicCfg.maxAgents}) reached, not creating agent for ${senderOpenId}`,
          );
          throw new DynamicAgentMutationSkipped(draft);
        }
        if (!(await canCreateForConfig(draft))) {
          throw new DynamicAgentMutationSkipped(draft);
        }

        if (!agentExists) {
          const workspaceTemplate =
            dynamicCfg.workspaceTemplate ?? "~/.aurotrone/workspace-{agentId}";
          const agentDirTemplate =
            dynamicCfg.agentDirTemplate ?? "~/.aurotrone/agents/{agentId}/agent";
          const workspace = resolveUserPath(
            workspaceTemplate.replace("{userId}", senderOpenId).replace("{agentId}", agentId),
          );
          const agentDir = resolveUserPath(
            agentDirTemplate.replace("{userId}", senderOpenId).replace("{agentId}", agentId),
          );
          log(`feishu: creating dynamic agent "${agentId}" for user ${senderOpenId}`);
          log(`  workspace: ${workspace}`);
          log(`  agentDir: ${agentDir}`);
          await fs.promises.mkdir(workspace, { recursive: true });
          await fs.promises.mkdir(agentDir, { recursive: true });
          draft.agents = {
            ...draft.agents,
            entries: { ...draft.agents?.entries, [agentId]: { workspace, agentDir } },
          };
        } else {
          log(`feishu: agent "${agentId}" exists, adding missing binding for ${senderOpenId}`);
        }

        draft.bindings = [
          ...(draft.bindings ?? []),
          {
            agentId,
            match: {
              channel: "feishu",
              accountId,
              peer: { kind: "direct", id: senderOpenId },
            },
          },
        ];
        return { created: true };
      },
    })
    .catch((error: unknown) => {
      if (error instanceof DynamicAgentMutationSkipped) {
        skippedCfg = error.cfg;
        return null;
      }
      throw error;
    });
  if (!committed) {
    return { created: false, updatedCfg: skippedCfg ?? currentCfg };
  }

  return {
    created: committed.result?.created ?? false,
    updatedCfg: runtime.config.current() as AurotroneConfig,
  };
}

function resolveUserPath(p: string): string {
  if (p.startsWith("~/")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}
