import fs from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import {
  createAurotroneTestInstance,
  type AurotroneTestInstance,
} from "./helpers/aurotrone-test-instance.js";

const API_KEY = "aurorouter-e2e-secret";
const MODEL_ID = "openai/gpt-5.5";
const MODEL_REF = `aurorouter/${MODEL_ID}`;
const SUCCESS_MARKER = "AUROROUTER_E2E_OK";

type CapturedRequest = {
  method: string;
  path: string;
  authorization?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: Record<string, unknown>;
};

const instances: AurotroneTestInstance[] = [];
const routers: Awaited<ReturnType<typeof startFakeAuroRouter>>[] = [];

afterEach(async () => {
  await Promise.allSettled(instances.splice(0).map((instance) => instance.cleanup()));
  await Promise.allSettled(routers.splice(0).map((router) => router.close()));
});

describe("AuroRouter managed gateway contract", () => {
  it("boots from a SecretRef, reports truthful readiness, and routes an attributed agent turn", async () => {
    const router = await startFakeAuroRouter();
    routers.push(router);
    const instance = await createAurotroneTestInstance({
      name: "aurorouter-managed-gateway",
      env: {
        AUROROUTER_API_KEY: API_KEY,
        AUROTRONE_SKIP_PROVIDERS: undefined,
        AUROTRONE_TEST_FAST: "1",
        AUROTRONE_TEST_MINIMAL_GATEWAY: undefined,
      },
    });
    instances.push(instance);
    instance.env.AUROTRONE_GATEWAY_PORT = String(instance.port);
    const logFile = path.join(instance.stateDir, "aurorouter.log");
    const cliOutput: string[] = [];
    const cli = async (args: string[]) => {
      const result = await instance.cli(args, { timeoutMs: 120_000 });
      cliOutput.push(result.stdout, result.stderr);
      expect(result.code, result.stderr).toBe(0);
      return result.stdout;
    };

    const patchPath = await instance.state.writeText(
      "aurorouter.patch.json5",
      JSON.stringify(
        {
          plugins: {
            allow: ["aurorouter"],
            entries: { aurorouter: { enabled: true } },
          },
          models: {
            providers: {
              aurorouter: {
                baseUrl: router.baseUrl,
                apiKey: { source: "env", provider: "default", id: "AUROROUTER_API_KEY" },
                headers: { "X-AuroRouter-Project-Id": "fakeco-e2e" },
              },
            },
          },
          logging: { file: logFile, level: "debug" },
          agents: { defaults: { model: { primary: MODEL_REF } } },
        },
        null,
        2,
      ),
    );
    expect(await cli(["config", "patch", "--file", patchPath, "--dry-run", "--json"])).toMatch(
      /"ok"\s*:\s*true/u,
    );
    await cli(["config", "patch", "--file", patchPath]);

    const configText = await fs.readFile(instance.configPath, "utf8");
    expect(JSON.parse(configText)).toMatchObject({
      models: {
        providers: {
          aurorouter: {
            apiKey: { source: "env", provider: "default", id: "AUROROUTER_API_KEY" },
            baseUrl: router.baseUrl,
            headers: { "X-AuroRouter-Project-Id": "fakeco-e2e" },
          },
        },
      },
      agents: { defaults: { model: { primary: MODEL_REF } } },
      plugins: {
        allow: expect.arrayContaining(["aurorouter"]),
        entries: { aurorouter: { enabled: true } },
      },
    });
    expect(configText).not.toContain(API_KEY);

    await instance.startGateway();
    const gatewayReadiness = await waitForGatewayReadiness(instance);
    expect(gatewayReadiness).toMatchObject({ ready: true, failing: [] });

    const listedModels = JSON.parse(
      await cli(["models", "list", "--all", "--provider", "aurorouter", "--refresh", "--json"]),
    );
    expect(listedModels.models).toEqual([expect.objectContaining({ key: MODEL_REF })]);

    const probe = await cli([
      "models",
      "status",
      "--probe",
      "--probe-provider",
      "aurorouter",
      "--probe-max-tokens",
      "8",
      "--json",
    ]);
    expect(probe).toMatch(/"provider"\s*:\s*"aurorouter"/u);
    expect(probe).toMatch(/"status"\s*:\s*"ok"/u);

    const agent = await cli([
      "agent",
      "--agent",
      "main",
      "--model",
      MODEL_REF,
      "--message",
      `Reply exactly: ${SUCCESS_MARKER}`,
      "--json",
    ]);
    expect(JSON.parse(agent).result.payloads[0]?.text).toBe(SUCCESS_MARKER);

    const inferenceRequests = router.requests.filter(
      (request) => request.method === "POST" && request.path === "/v1/responses",
    );
    expect(inferenceRequests.length).toBeGreaterThanOrEqual(2);
    expect(inferenceRequests.at(-1)).toMatchObject({
      authorization: `Bearer ${API_KEY}`,
      body: { model: MODEL_ID, stream: true },
      headers: {
        "x-aurorouter-agent-id": "main",
        "x-aurorouter-client": "aurotrone",
        "x-aurorouter-project-id": "fakeco-e2e",
      },
    });
    const sessionId = inferenceRequests.at(-1)?.headers["x-aurorouter-session-id"];
    const requestId = inferenceRequests.at(-1)?.headers["x-request-id"];
    expect(JSON.stringify(inferenceRequests.at(-1)?.body)).toContain(SUCCESS_MARKER);
    expect(typeof sessionId).toBe("string");
    expect(String(sessionId).length).toBeGreaterThan(0);
    expect(String(sessionId).length).toBeLessThanOrEqual(256);
    expect(typeof requestId).toBe("string");
    expect(String(requestId)).toMatch(/:model:\d+$/u);
    expect(String(requestId).length).toBeLessThanOrEqual(128);

    const fileLog = await fs.readFile(logFile, "utf8");
    expect(fileLog).toContain(
      `[model-fetch] start provider=aurorouter api=openai-responses model=${MODEL_ID} method=POST url=${router.baseUrl}/v1/responses`,
    );
    expect(fileLog).toContain(
      `[model-fetch] response provider=aurorouter api=openai-responses model=${MODEL_ID} status=200`,
    );
    expect([...cliOutput, fileLog, instance.logs()].join("\n")).not.toContain(API_KEY);
  }, 240_000);
});

async function waitForGatewayReadiness(
  instance: AurotroneTestInstance,
): Promise<{ ready: boolean; failing: string[] }> {
  const url = `http://127.0.0.1:${instance.port}/readyz`;
  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return (await response.json()) as { ready: boolean; failing: string[] };
      }
    } catch {}
    await delay(10);
  }
  throw new Error(`gateway did not become ready: ${instance.logs()}`);
}

async function startFakeAuroRouter() {
  const requests: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    void handleAuroRouterRequest(req, res, requests).catch((error: unknown) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: String(error) } }));
    });
  });
  const close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  };
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    await close();
    throw new Error("fake AuroRouter did not bind a TCP port");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close,
  };
}

async function handleAuroRouterRequest(
  req: IncomingMessage,
  res: ServerResponse,
  requests: CapturedRequest[],
): Promise<void> {
  const method = req.method ?? "GET";
  const requestPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const bodyText = Buffer.concat(chunks).toString("utf8");
  const body = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : undefined;
  const authorization = req.headers.authorization;
  requests.push({ method, path: requestPath, authorization, headers: { ...req.headers }, body });

  if (authorization !== `Bearer ${API_KEY}`) {
    writeJson(res, 401, { error: { message: "unauthorized" } });
    return;
  }

  if (method === "GET" && requestPath === "/v1/catalog") {
    writeJson(res, 200, {
      providers: [
        {
          id: "openai",
          displayName: "OpenAI",
          openaiCompatible: true,
          nativeBaseUrl: "/v1/native/openai",
          routes: [],
          models: [
            {
              id: MODEL_ID,
              upstream: "gpt-5.5",
              capabilities: ["llm.responses"],
            },
          ],
        },
      ],
    });
    return;
  }

  if (method === "GET" && requestPath === "/v1/usage") {
    writeJson(res, 200, {
      budget: { configured: false, ledger: "unmetered" },
      usage: { summary: { requestCount: 0, totalTokens: 0, actualCostMicros: 0 } },
    });
    return;
  }

  if (method === "POST" && requestPath === "/v1/responses") {
    const matches = JSON.stringify(body ?? {}).match(/AUROROUTER_[A-Z0-9_]+/gu);
    writeResponsesStream(res, matches?.at(-1) ?? "AUROROUTER_PROBE_OK");
    return;
  }

  writeJson(res, 404, { error: { message: `unexpected ${method} ${requestPath}` } });
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function writeResponsesStream(res: ServerResponse, text: string): void {
  const itemId = "msg_aurorouter_e2e";
  const position = { item_id: itemId, output_index: 0, content_index: 0 };
  const message = { type: "message", id: itemId, role: "assistant" };
  const completed = {
    ...message,
    status: "completed",
    content: [{ type: "output_text", text, annotations: [] }],
  };
  const events = [
    {
      type: "response.output_item.added",
      item: { ...message, content: [], status: "in_progress" },
    },
    { type: "response.output_text.delta", ...position, delta: text },
    { type: "response.output_text.done", ...position, text },
    { type: "response.output_item.done", item: completed },
    {
      type: "response.completed",
      response: {
        id: "resp_aurorouter_e2e",
        status: "completed",
        output: [completed],
        usage: {
          input_tokens: 11,
          output_tokens: 7,
          total_tokens: 18,
          input_tokens_details: { cached_tokens: 0 },
        },
      },
    },
  ];
  res.writeHead(200, {
    "cache-control": "no-store",
    connection: "keep-alive",
    "content-type": "text/event-stream",
    "x-aurorouter-content-retention": "off",
    "x-aurorouter-upstream-provider": "openai",
    "x-request-id": "aurorouter-e2e-request",
  });
  for (const event of events) {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  res.end("data: [DONE]\n\n");
}
