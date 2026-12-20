import { afterEach, expect, it } from "vitest";
import vectors from "../../test/fixtures/aurotrone-id/sandbox-host-vectors.json" with { type: "json" };
import { setAurotroneIdAuroOriginResolver } from "./aurotrone-id/auro-origin.js";
import { resolveSandboxView } from "./sandbox-view.js";
import { makeClient } from "./server-broadcast.test-helpers.js";

afterEach(() => setAurotroneIdAuroOriginResolver(undefined));

function viewForOrigin(origin: string) {
  setAurotroneIdAuroOriginResolver(() => origin);
  const { client } = makeClient("sandbox-view", "operator", ["operator.read"]);
  client.browserOrigin = { aurotroneIdTunnel: true };
  return resolveSandboxView("/mcp-app-sandbox", client);
}

it.each(vectors.filter(({ name }) => name !== "test-host-with-port"))(
  "maps $name to its fixed-length production sandbox URL",
  ({ auroHost, sandboxLabel }) => {
    const result = viewForOrigin(`https://${auroHost}`);
    if (!result) {
      throw new Error("Missing linked auro sandbox");
    }
    const url = new URL(result.sandboxUrl);
    const separator = auroHost.indexOf(".");
    const sandboxHost = sandboxLabel + auroHost.slice(separator).toLowerCase();
    expect(url.host).toBe(sandboxHost);
    expect(url.hostname.split(".")[0]).toHaveLength(37);
    expect(url.origin).toBe(`https://${sandboxHost}`);
    expect(result.sandboxOrigin).toBe(url.origin);
    expect(url.pathname).toBe("/mcp-app-sandbox");
    expect(url.searchParams.get("auro")).toBe(auroHost.slice(0, separator).toLowerCase());
    expect(url.searchParams.get("cspv")).toBe("1");
    expect(result.sandboxShellHtml).toContain("ui/notifications/sandbox-proxy-ready");
  },
);

it.each(vectors.filter(({ name }) => name === "test-host-with-port"))(
  "hashes the complete $name input including its port",
  ({ auroHost, sandboxLabel }) => {
    const result = viewForOrigin(`http://${auroHost}`);
    if (!result) {
      throw new Error("Missing linked auro sandbox");
    }
    expect(new URL(result.sandboxUrl).hostname.split(".")[0]).toBe(sandboxLabel);
  },
);
