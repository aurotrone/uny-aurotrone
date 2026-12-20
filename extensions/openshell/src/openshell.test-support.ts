import type { CreateSandboxBackendParams } from "aurotrone/plugin-sdk/sandbox";
import {
  createSandboxBrowserConfig,
  createSandboxPruneConfig,
  createSandboxSshConfig,
} from "aurotrone/plugin-sdk/test-fixtures";

export function trustedOpenShellRuntimeOutput(phase = "Ready"): string {
  return JSON.stringify({
    phase,
    annotations: { "aurotrone.ai/creation-source": `v1:${"1".repeat(64)}` },
  });
}

export function createOpenShellBackendSandboxConfig(): CreateSandboxBackendParams["cfg"] {
  return {
    mode: "all",
    backend: "openshell",
    scope: "session",
    workspaceAccess: "rw",
    workspaceRoot: "/tmp/aurotrone-sandboxes",
    dockerTmpfsSource: "configured",
    docker: {
      image: "aurotrone-sandbox:bookworm-slim",
      containerPrefix: "aurotrone-sbx-",
      workdir: "/workspace",
      readOnlyRoot: false,
      tmpfs: [],
      network: "none",
      capDrop: [],
      binds: [],
      env: {},
    },
    ssh: createSandboxSshConfig("/tmp/aurotrone-sandboxes"),
    browser: createSandboxBrowserConfig(),
    tools: { allow: ["*"], deny: [] },
    prune: createSandboxPruneConfig(),
  };
}

export function createOpenShellRuntimeEntryFixture(runtimeId: string, configLabel = "aurotrone") {
  return {
    containerName: runtimeId,
    backendId: "openshell",
    runtimeLabel: runtimeId,
    sessionKey: "agent:main",
    createdAtMs: 1,
    lastUsedAtMs: 1,
    image: configLabel,
    configLabelKind: "Source",
  } as const;
}
