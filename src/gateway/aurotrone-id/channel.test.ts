import { describe, expect, it } from "vitest";
import { resolveAurotroneIdClientChannel } from "./channel.js";

describe("Aurotrone ID client channel", () => {
  it("treats only handshake-attested direct loopback as the local operator", () => {
    expect(resolveAurotroneIdClientChannel({ internal: { isLocalClient: true } })).toBe(
      "local_operator",
    );
    expect(resolveAurotroneIdClientChannel({ internal: {} })).toBeUndefined();
    expect(resolveAurotroneIdClientChannel(undefined)).toBeUndefined();
  });

  it("never lets a relayed client act as the local operator", () => {
    expect(
      resolveAurotroneIdClientChannel({
        internal: { isLocalClient: true, aurotroneIdPeerKey: `iroh:${"ab".repeat(32)}` },
      }),
    ).toBe("tunnel");
  });
});
