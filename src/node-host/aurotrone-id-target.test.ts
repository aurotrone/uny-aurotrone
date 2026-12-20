import { expect, test } from "vitest";
import { fingerprint } from "../../packages/aurotrone-id-protocol/src/index.js";
import { buildWorld } from "../../packages/aurotrone-id-protocol/src/testing/world.js";
import { normalizeGatewayConfig } from "./config-shared.js";
import { dialableNodeHostAurotroneIdTarget } from "./aurotrone-id-target.js";

const world = await buildWorld();
const target = {
  hostname: world.binding.body.hostname,
  pin: {
    auro_id: world.binding.body.auro_id,
    root_fp: await fingerprint(world.rootPub),
    binding_seq: 1,
  },
  evidence: { root_pub: world.rootPub, binding: world.binding },
  relayUrl: "https://relay.example/",
};
const normalize = (discoveryUrl?: string) =>
  normalizeGatewayConfig({
    kind: "aurotrone-id",
    aurotroneId: { ...target, ...(discoveryUrl === undefined ? {} : { discoveryUrl }) },
  });

test("saved target retains independent Discovery routing without inferring an origin", () => {
  const legacy = normalize()?.aurotroneId;
  expect(legacy?.discoveryUrl).toBeUndefined();
  expect(() => dialableNodeHostAurotroneIdTarget(legacy!)).toThrow("Discovery origin");
  expect(normalize("https://discovery.example/")?.aurotroneId?.discoveryUrl).toBe(
    "https://discovery.example",
  );
  expect(normalize("http://localhost:8787/")?.aurotroneId?.discoveryUrl).toBe(
    "http://localhost:8787",
  );
});

test.each([
  "http://remote.example",
  Object.assign(new URL("https://api.example"), { username: "user", password: "fixture" }).href,
  "https://api.example/path",
  "https://api.example/?q=1",
  "https://api.example/#x",
])("rejects non-origin Discovery routing %s", (url) => {
  expect(() => normalize(url)).toThrow("Discovery origin");
});

test("saved freshness keeps the K_gw its snapshot order belongs to", () => {
  const marker = { seq: 3, issued_at: 1, binding_seq: 1, k_gw: world.gateway.pub };
  const saved = normalizeGatewayConfig({
    kind: "aurotrone-id",
    aurotroneId: { ...target, freshness: { auro_id: target.pin.auro_id, snapshot: marker } },
  })?.aurotroneId;
  expect(saved?.v !== 2 && saved?.freshness?.snapshot).toEqual(marker);
  expect(() =>
    normalizeGatewayConfig({
      kind: "aurotrone-id",
      aurotroneId: {
        ...target,
        freshness: { auro_id: target.pin.auro_id, snapshot: { ...marker, k_gw: "nope" as never } },
      },
    }),
  ).toThrow("freshness");
});

test("a saved high-water above the pinned binding is capped on load (J5)", () => {
  const saved = normalizeGatewayConfig({
    kind: "aurotrone-id",
    aurotroneId: {
      ...target,
      freshness: {
        auro_id: target.pin.auro_id,
        snapshot: { seq: 3, issued_at: 1, binding_seq: 50 },
      },
    },
  })?.aurotroneId;
  expect(saved?.v !== 2 && saved?.freshness?.snapshot?.binding_seq).toBe(1);
});
