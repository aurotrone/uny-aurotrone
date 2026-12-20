import { afterEach, describe, expect, it } from "vitest";
import { checkGatewayWsBrowserOrigin } from "../origin-check.js";
import { createAurotroneIdAuthority } from "./authority.js";
import {
  auroOriginOfRecord,
  isAurotroneIdAuroOrigin,
  setAurotroneIdAuroOriginResolver,
} from "./auro-origin.js";
import { linkedAuro, memoryStore, TEST_K_SRV } from "./aurotrone-id.test-support.js";

const AURO = "https://studio-k7x2q.auros.example.test";

afterEach(() => setAurotroneIdAuroOriginResolver(undefined));

describe("Aurotrone ID auro origin", () => {
  it("is the hostname of the linked auro's owner-signed binding", async () => {
    const auro = await linkedAuro();
    expect(auro.authority.current()?.binding?.body.hostname).toBe(
      "studio-k7x2q.auros.example.test",
    );
    expect(auroOriginOfRecord(auro.authority.current())).toBe(AURO);
  });

  it("follows a re-link: the new binding's hostname replaces the old one", async () => {
    const auro = await linkedAuro();
    const record = auro.authority.current()!;
    const relinked = {
      ...record,
      binding: {
        ...record.binding!,
        body: { ...record.binding!.body, hostname: "lab-k7x2q.auros.example.test" },
      },
    };
    setAurotroneIdAuroOriginResolver(() => auroOriginOfRecord(relinked));
    expect(isAurotroneIdAuroOrigin("https://lab-k7x2q.auros.example.test")).toBe(true);
    expect(isAurotroneIdAuroOrigin(AURO)).toBe(false);
  });

  it("does not exist after an unlink (no authority)", async () => {
    const auro = await linkedAuro();
    expect(auroOriginOfRecord({ ...auro.authority.current()!, authority: null })).toBeUndefined();
  });

  it("does not exist for a hostname that is only prepared", async () => {
    const authority = createAurotroneIdAuthority(memoryStore());
    const prep = await authority.prepareLink({
      kSrv: TEST_K_SRV,
      kGw: `ed25519:${"11".repeat(32)}`,
      hostname: "studio-k7x2q.auros.example.test",
    });
    expect("ok" in prep).toBe(false);
    expect(authority.current()?.hostname).toBe("studio-k7x2q.auros.example.test");
    expect(auroOriginOfRecord(authority.current())).toBeUndefined();
  });

  it("matches the published origin only, case-insensitively", () => {
    setAurotroneIdAuroOriginResolver(() => AURO);
    expect(isAurotroneIdAuroOrigin("https://STUDIO-k7x2q.auros.example.test")).toBe(true);
    expect(isAurotroneIdAuroOrigin("https://team-k7x2q.auros.example.test")).toBe(false);
    expect(isAurotroneIdAuroOrigin("http://studio-k7x2q.auros.example.test")).toBe(false);
    expect(isAurotroneIdAuroOrigin(undefined)).toBe(false);
    setAurotroneIdAuroOriginResolver(undefined);
    expect(isAurotroneIdAuroOrigin(AURO)).toBe(false);
  });
});

describe("WebSocket origin policy for a linked auro", () => {
  const tunnel = {
    origin: AURO,
    requestHost: "localhost",
    isLocalClient: false,
    aurotroneIdTunnel: true,
  };

  it("accepts the auro's own origin over the tunnel without allowedOrigins", () => {
    setAurotroneIdAuroOriginResolver(() => AURO);
    expect(checkGatewayWsBrowserOrigin(tunnel, {})).toEqual({
      ok: true,
      matchedBy: "aurotrone-id-auro",
    });
  });

  it("refuses it before the auro is linked and after Aurotrone ID stops", () => {
    expect(checkGatewayWsBrowserOrigin(tunnel, {}).ok).toBe(false);
    setAurotroneIdAuroOriginResolver(() => undefined);
    expect(checkGatewayWsBrowserOrigin(tunnel, {}).ok).toBe(false);
  });

  it("refuses the auro origin on a connection that did not come through the tunnel", () => {
    setAurotroneIdAuroOriginResolver(() => AURO);
    const { aurotroneIdTunnel: _tunnel, ...direct } = tunnel;
    expect(checkGatewayWsBrowserOrigin(direct, {}).ok).toBe(false);
  });

  it("refuses a different auro address under the same loader domain over the tunnel", () => {
    setAurotroneIdAuroOriginResolver(() => "https://studio-e61zr.crabd.xyz");
    const own = { ...tunnel, origin: "https://studio-e61zr.crabd.xyz" };
    expect(checkGatewayWsBrowserOrigin(own, {}).ok).toBe(true);
    for (const origin of [
      "https://team-e61zr.crabd.xyz",
      "https://studio-q9w4k.crabd.xyz",
      "https://crabd.xyz",
      "https://studio-e61zr.crabd.xyz.evil.example",
      "https://studio-e61zr.crabd.xyz:8443",
    ]) {
      expect(checkGatewayWsBrowserOrigin({ ...tunnel, origin }, {}).ok, origin).toBe(false);
    }
  });

  it("leaves direct loopback unchanged: local rules still decide, the auro origin is not special", () => {
    setAurotroneIdAuroOriginResolver(() => AURO);
    const local = {
      origin: "http://localhost:18790",
      requestHost: "localhost:18790",
      isLocalClient: true,
    };
    expect(checkGatewayWsBrowserOrigin(local, {}).ok).toBe(true);
    const auro = { origin: AURO, requestHost: "localhost:18790", isLocalClient: true };
    expect(checkGatewayWsBrowserOrigin(auro, {}).ok).toBe(false);
  });

  it("keeps the configured allowlist working over the tunnel", () => {
    const other = { ...tunnel, origin: "https://team-k7x2q.auros.example.test" };
    const cfg = { gateway: { controlUi: { allowedOrigins: [other.origin] } } };
    expect(checkGatewayWsBrowserOrigin(other, cfg).ok).toBe(true);
  });
});
