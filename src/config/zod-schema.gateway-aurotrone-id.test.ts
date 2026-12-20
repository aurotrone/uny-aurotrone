import { describe, expect, it } from "vitest";
import { AurotroneSchema } from "./zod-schema.js";

const parse = (aurotroneId: unknown) => AurotroneSchema.safeParse({ gateway: { aurotroneId } });

describe("gateway.aurotroneId", () => {
  it("round-trips the Labs switch and service endpoints", () => {
    const aurotroneId = {
      enabled: true,
      issuerUrl: "https://issuer.example.test/api/auth",
      clientId: "control-ui-client",
      discoveryUrl: "https://discovery.example.test",
      relayUrl: "https://relay.example.test/",
      loaderDomain: "loader.example.test",
    };
    const parsed = parse(aurotroneId);
    expect(parsed.success && parsed.data.gateway?.aurotroneId).toStrictEqual(aurotroneId);
  });

  it("requires an explicit known protocol without adding a default to existing configs", () => {
    for (const protocol of ["v1", "v2"]) {
      const result = parse({ protocol });
      expect(result.success && result.data.gateway?.aurotroneId).toStrictEqual({ protocol });
    }
    expect(parse({ protocol: "auto" }).success).toBe(false);
    expect(parse({ protocol: 2 }).success).toBe(false);
  });

  it("allows plain HTTP only for loopback testbeds", () => {
    expect(parse({ relayUrl: "http://127.0.0.1:47351/" }).success).toBe(true);
    expect(parse({ relayUrl: "http://relay.example.test/" }).success).toBe(false);
  });

  it("accepts a nonempty relay list and validates each URL", () => {
    const relayUrls = ["https://relay.example.test/", "https://relay2.example.test/"];
    const parsed = parse({ relayUrls });
    expect(parsed.success && parsed.data.gateway?.aurotroneId?.relayUrls).toEqual(relayUrls);
    expect(parse({ relayUrls: [] }).success).toBe(false);
    expect(parse({ relayUrls: [relayUrls[0], "http://relay2.example.test/"] }).success).toBe(false);
  });

  it("rejects unknown keys and non-domain loader values", () => {
    expect(parse({ enabled: true, endpointId: "x" }).success).toBe(false);
    expect(parse({ loaderDomain: "https://loader.example.test" }).success).toBe(false);
  });
});
