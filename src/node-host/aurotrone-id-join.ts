import {
  ed25519SignerFromSeed,
  parseNodeJoinLink,
  sameGeneration,
} from "../../packages/aurotrone-id-protocol/src/index.js";
import { runNodeDaemonInstall } from "../cli/node-cli/daemon.js";
import { captureRuntimeConfigAsyncReader } from "../config/config.js";
import { getMachineDisplayName } from "../infra/machine-name.js";
import { defaultRuntime } from "../runtime.js";
import { getAsyncWorkSignal } from "../shared/async-work-scope.js";
import { normalizeNodeHostCommands } from "./config-shared.js";
import { loadNodeHostConfig, refreshNodeHostAurotroneIdTarget } from "./config.js";
import { AurotroneIdNodeRemovedError } from "./aurotrone-id-discovery.js";
import { enrollNode } from "./aurotrone-id-enrollment.js";
import { parseNodeDiscoveryOrigin } from "./aurotrone-id-target.js";
import { loadNodeTunnelKey } from "./aurotrone-id-transport.js";
import { enrollNodeV2, refreshNodeV2Route } from "./aurotrone-id-v2-enrollment.js";
import { parseNodeV2Link } from "./aurotrone-id-v2-target.js";
import { runNodeHost } from "./runner.js";
import { prepareNodeHostRuntime } from "./runtime.js";
import { ensureNodeHostStateReady } from "./startup-state-readiness.js";

export type NodeJoinOptions = {
  service?: boolean;
  discoveryUrl?: string;
  displayName?: string;
  commands?: string[];
  allCommands?: boolean;
};

export async function runNodeJoin(linkText: string, opts: NodeJoinOptions): Promise<void> {
  const url = URL.parse(linkText);
  const link =
    url?.host === "join" && !url.pathname && !new URLSearchParams(url.hash.slice(1)).has("v")
      ? parseNodeJoinLink(linkText)
      : parseNodeV2Link(linkText);
  if (!link) {
    throw new Error("Invalid Aurotrone ID node join link; copy a fresh link from the owner.");
  }
  if (opts.commands !== undefined && opts.allCommands) {
    throw new Error("--all-commands cannot be combined with --commands");
  }
  if (process.platform === "win32") {
    throw new Error("Labs Aurotrone ID node transport currently requires Unix sockets");
  }
  const saved = await loadNodeHostConfig();
  const previous = saved?.gateway?.aurotroneId;
  const discovery =
    opts.discoveryUrl ??
    ("auro_id" in link ? (link.discovery_url ?? previous?.discoveryUrl) : undefined);
  if ("auro_id" in link && !discovery) {
    throw new Error(
      "Discovery API origin is not configured; pass --discovery-url <https-origin> from the auro owner.",
    );
  }
  const discoveryUrl = discovery ? parseNodeDiscoveryOrigin(discovery) : undefined;
  const cfg = await captureRuntimeConfigAsyncReader()();
  if (cfg.nodeHost?.workerRuns?.isolation === "container") {
    throw new Error("Labs Aurotrone ID node transport supports native-process workers only");
  }
  const commands =
    opts.commands !== undefined
      ? normalizeNodeHostCommands(opts.commands)
      : opts.allCommands
        ? undefined
        : saved?.commands;
  const fallbackDisplayName = await getMachineDisplayName();
  const displayName = opts.displayName?.trim() || saved?.displayName || fallbackDisplayName;
  await ensureNodeHostStateReady();
  const preparedRuntime = await prepareNodeHostRuntime({
    config: cfg,
    env: process.env,
    enableAgentRuns: true,
    receivesLocalMcpPolicy: true,
    installedAppsSharingEnabled: saved?.installedAppsSharing,
    commands,
  });
  const enrollment = {
    description: {
      display_name: displayName,
      platform: process.platform,
      commands: preparedRuntime.manifest.commands,
      caps: preparedRuntime.manifest.caps,
    },
    signal: getAsyncWorkSignal(),
    log: (message: string) => defaultRuntime.log(message),
  };
  let target;
  if ("auro_id" in link) {
    if (previous?.v === 2) {
      throw new Error("A v2 node target requires a v2 invitation");
    }
    const key = await loadNodeTunnelKey();
    const signer = await ed25519SignerFromSeed(key).finally(() => key.fill(0));
    target = await enrollNode({
      ...enrollment,
      link,
      discoveryUrl: parseNodeDiscoveryOrigin(discoveryUrl),
      signer,
      previous:
        previous && saved
          ? {
              target: previous,
              persist: (next) =>
                refreshNodeHostAurotroneIdTarget({
                  nodeId: saved.nodeId,
                  expected: previous,
                  target: { ...next, discoveryUrl: previous.discoveryUrl },
                }),
            }
          : undefined,
    });
  } else {
    if (previous?.v === 2 && previous.auroId === link.auroId && sameGeneration(previous, link)) {
      const admitted = await refreshNodeV2Route(
        previous,
        enrollment.signal ?? new AbortController().signal,
      ).then(
        () => true,
        (error: unknown) => {
          if (error instanceof AurotroneIdNodeRemovedError) {
            return false;
          }
          throw error;
        },
      );
      if (admitted) {
        throw new Error(
          `This node is already admitted to ${link.hostname}; run \`aurotrone node run\` to reconnect. To change its commands, ask the owner to remove it on the Access page, then join with a new link.`,
        );
      }
    }
    const settings = cfg.gateway?.aurotroneId;
    target = await enrollNodeV2({
      ...enrollment,
      link,
      discoveryUrl: discoveryUrl ?? settings?.discoveryUrl,
      relayUrl: settings?.relayUrls?.[0] ?? settings?.relayUrl,
    });
  }
  getAsyncWorkSignal()?.throwIfAborted();
  const gateway = { kind: "aurotrone-id" as const, aurotroneId: target };
  const result = await runNodeHost({
    gatewayTarget: gateway,
    gatewayHost: "",
    gatewayPort: 0,
    displayName,
    commands,
    allCommands: opts.allCommands,
    preparedRuntime,
    ...(opts.service ? { stopAfterFirstConnect: true } : {}),
  });
  if (opts.service) {
    getAsyncWorkSignal()?.throwIfAborted();
    if (!result?.connected) {
      throw new Error("Node did not complete its first connection; service was not installed.");
    }
    await runNodeDaemonInstall({
      displayName,
      commands,
      allCommands: opts.allCommands,
      force: true,
    });
  }
}
