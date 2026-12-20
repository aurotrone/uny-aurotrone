import { describe, expect, it } from "vitest";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import {
  resolveChatAttachmentMaxBytes,
  resolveChatAttachmentPolicy,
} from "./chat-attachment-policy.js";

const MB = 1024 * 1024;

const cfgWithMediaMaxMb = (value: unknown): AurotroneConfig =>
  ({ agents: { defaults: { mediaMaxMb: value } } }) as unknown as AurotroneConfig;

describe("resolveChatAttachmentMaxBytes", () => {
  it("keeps an enormous mediaMaxMb representable instead of overflowing", () => {
    expect(resolveChatAttachmentMaxBytes(cfgWithMediaMaxMb(1e308))).toBe(Number.MAX_SAFE_INTEGER);
  });
});

const MAX_ADVERTISED_BYTES = Math.floor(((25 * MB - 256 * 1024) * 3) / 4);

describe("resolveChatAttachmentPolicy", () => {
  it("clamps the advertised ceiling to what one WS frame can carry as base64", () => {
    expect(resolveChatAttachmentPolicy({} as AurotroneConfig).maxBytes).toBe(MAX_ADVERTISED_BYTES);
    expect(resolveChatAttachmentPolicy(cfgWithMediaMaxMb(50)).maxBytes).toBe(MAX_ADVERTISED_BYTES);
    expect(MAX_ADVERTISED_BYTES).toBeLessThan(20 * MB);
  });

  it("keeps legacy frames unchanged and honors smaller configured limits for separate video uploads", () => {
    expect(resolveChatAttachmentPolicy({})).not.toHaveProperty("maxVideoUploadBytes");
    expect(resolveChatAttachmentPolicy({}, true)).toMatchObject({
      maxBytes: MAX_ADVERTISED_BYTES,
      maxVideoUploadBytes: 40_000_000,
    });
    expect(resolveChatAttachmentPolicy(cfgWithMediaMaxMb(5), true).maxVideoUploadBytes).toBe(
      5 * MB,
    );
  });

  it("keeps both ceilings positive so the hello-ok schema stays satisfiable", () => {
    const policy = resolveChatAttachmentPolicy(cfgWithMediaMaxMb(0.0000001));
    expect(policy.maxBytes).toBeGreaterThanOrEqual(1);
    expect(policy.maxImageBytes).toBeGreaterThanOrEqual(1);
  });
});
