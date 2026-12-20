import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runInNewContext } from "node:vm";
import * as processRuntime from "aurotrone/plugin-sdk/process-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import YAML from "yaml";
import { buildQaDockerHarnessImage, writeQaDockerHarnessFiles } from "./docker-harness.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  vi.restoreAllMocks();
});
async function scaffold(options: Partial<Parameters<typeof writeQaDockerHarnessFiles>[0]> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "qa-docker-"));
  roots.push(root);
  const outputDir = path.join(root, "scaffold");
  const repoRoot = path.join(root, "repo #hash");
  await mkdir(repoRoot);
  await writeQaDockerHarnessFiles({
    outputDir,
    repoRoot,
    bindUiDist: true,
    ...options,
  });
  const read = (file: string) => readFile(path.join(outputDir, file), "utf8");
  const compose = await read("docker-compose.qa.yml");
  const services = (
    YAML.parse(compose) as {
      services: Record<
        string,
        {
          build?: { context?: string };
          healthcheck?: { test?: string[] };
          environment?: Record<string, string>;
          volumes?: string[];
        }
      >;
    }
  ).services;
  return { compose, services, read };
}
function contains(text: string, snippets: string[]) {
  for (const snippet of snippets) {
    expect(text).toContain(snippet);
  }
}

describe("qa docker harness", () => {
  it("writes compose, env, config, and workspace scaffold files", async () => {
    const { compose, services, read } = await scaffold({
      gatewayPort: 18889,
      qaLabPort: 43124,
      providerBaseUrl: "http://host.docker.internal:45123/v1",
      usePrebuiltImage: true,
    });

    expect(services["qa-mock-openai"]?.environment).toMatchObject({
      AUROTRONE_ENABLE_PRIVATE_QA_CLI: "1",
      AUROTRONE_PROFILE: "",
    });
    expect(services["qa-mock-openai"]?.environment).not.toHaveProperty("AUROTRONE_CONFIG_PATH");
    expect(services["qa-mock-openai"]?.volumes).toBeUndefined();
    expect(services["qa-lab"]?.environment).toMatchObject({
      AUROTRONE_ENABLE_PRIVATE_QA_CLI: "1",
      AUROTRONE_CONFIG_PATH: "/opt/aurotrone-scaffold/aurotrone.json",
      AUROTRONE_STATE_DIR: "/tmp/aurotrone/state",
    });
    expect(services["qa-lab"]?.volumes).toContain("./state:/opt/aurotrone-scaffold:ro");
    const healthcheck = services["aurotrone-qa-gateway"]?.healthcheck?.test;
    expect(healthcheck?.slice(0, 3)).toEqual(["CMD", "node", "-e"]);
    const healthcheckScript = healthcheck?.[3];
    if (!healthcheckScript) {
      throw new Error("Gateway healthcheck script was not generated");
    }
    for (const outcome of ["ok", "http-error", "network-error"] as const) {
      const events: string[] = [];
      const fetch = vi.fn(async () => {
        if (outcome === "network-error") {
          throw new Error("connection refused");
        }
        return {
          ok: outcome === "ok",
          body: {
            cancel: async () => {
              await Promise.resolve();
              events.push("body-cancelled");
            },
          },
        };
      });
      await runInNewContext(healthcheckScript, {
        fetch,
        process: {
          set exitCode(code: number) {
            events.push("status:" + code);
          },
        },
      });
      expect(fetch).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:18789/healthz");
      expect(events).toEqual(
        outcome === "network-error"
          ? ["status:1"]
          : ["body-cancelled", outcome === "ok" ? "status:0" : "status:1"],
      );
    }
    expect(compose).toContain("--control-ui-proxy-target http://aurotrone-qa-gateway:18789/");
    expect(compose).not.toContain("--control-ui-token");
    expect(compose).not.toContain("qa-token");
    contains(compose, [
      "image: aurotrone:qa-local-prebaked",

      '      - "127.0.0.1:18889:18789"',
      '      - "127.0.0.1:43124:43123"',
      "      - sh",
      "      - -lc",

      "--send-kickoff-on-start",
      "--ui-dist-dir /opt/aurotrone-qa-lab-ui",
      "cp -R /opt/aurotrone-scaffold/seed-workspace/. /tmp/aurotrone/workspace/ && rm -rf /tmp/aurotrone/workspace/repo && ln -s /opt/aurotrone-repo /tmp/aurotrone/workspace/repo",
      "AUROTRONE_CONFIG_PATH: /tmp/aurotrone/aurotrone.json",
      "AUROTRONE_STATE_DIR: /tmp/aurotrone/state",
      'AUROTRONE_NO_RESPAWN: "1"',
    ]);

    const envExample = await read(".env.example");
    contains(envExample, [
      "AUROTRONE_GATEWAY_TOKEN=qa-token",
      "QA_BUS_BASE_URL=http://qa-lab:43123",
      "QA_PROVIDER_BASE_URL=http://host.docker.internal:45123/v1",
      "QA_LAB_URL=http://127.0.0.1:43124",
    ]);

    const configText = await read("state/aurotrone.json");
    const config = JSON.parse(configText) as {
      plugins?: {
        allow?: string[];
        entries?: Record<string, { enabled?: boolean }>;
      };
    };
    expect(configText).not.toContain('"allowInsecureAuth"');
    contains(configText, [
      '"pluginToolsMcpBridge": true',
      '"openAuroToolsMcpBridge": true',
      "/app/dist/control-ui",
      "C-3PO QA",
      '"/tmp/aurotrone/workspace"',
    ]);
    expect(config.plugins?.allow).toContain("qa-lab");
    expect(config.plugins?.entries?.["qa-lab"]?.enabled).toBe(true);

    const kickoff = await read("state/seed-workspace/QA_KICKOFF_TASK.md");
    expect(kickoff).toContain("Lobster Invaders");

    const scenarios = await read("state/seed-workspace/QA_SCENARIOS.yaml");
    contains(scenarios, ["pack:", "subagent-fanout-synthesis"]);

    const readme = await read("README.md");
    contains(readme, ["in-process restarts inside Docker", "pnpm qa:lab:watch"]);
  });

  it("builds the reusable QA image with bundled QA extensions", async () => {
    const calls: string[] = [];
    vi.spyOn(processRuntime, "runExec").mockImplementation(async (command, args, options) => {
      const cwd = typeof options === "number" ? undefined : options?.cwd;
      calls.push([command, ...args, `@${cwd}`].join(" "));
      return { stdout: "", stderr: "" };
    });
    const result = await buildQaDockerHarnessImage({
      repoRoot: "/repo/aurotrone",
      imageName: "aurotrone:qa-local-prebaked",
    });

    expect(result.imageName).toBe("aurotrone:qa-local-prebaked");
    expect(calls).toEqual([
      "docker build -t aurotrone:qa-local-prebaked --build-arg AUROTRONE_EXTENSIONS=acpx qa-channel qa-lab -f Dockerfile . @/repo/aurotrone",
    ]);
  });

  it("quotes generated compose paths so shell-sensitive repo paths survive YAML parsing", async () => {
    const { compose, services } = await scaffold({ usePrebuiltImage: false });
    expect(compose).toContain('AUROTRONE_EXTENSIONS: "acpx qa-channel qa-lab"');
    expect(services["qa-mock-openai"]?.build?.context).toBe("../repo #hash");
    expect(services["qa-lab"]?.volumes).toContain(
      "../repo #hash/extensions/qa-lab/web/dist:/opt/aurotrone-qa-lab-ui:ro",
    );
    expect(services["qa-lab"]?.volumes).toContain(
      "../repo #hash/taxonomy.yaml:/app/taxonomy.yaml:ro",
    );
    expect(services["aurotrone-qa-gateway"]?.volumes).toContain(
      "../repo #hash:/opt/aurotrone-repo:ro",
    );
  });
});
