import { describe, expect, it } from "vitest";
import { AurotroneSchema } from "./zod-schema.js";

function cloudProfile(profile: Record<string, unknown>) {
  return { cloudWorkers: { profiles: { development: { provider: "qa-lab", ...profile } } } };
}

describe("AurotroneSchema cloudWorkers config", () => {
  it.each([{ "github.com/acme/app": " " }, { "github.com/acme": "development" }])(
    "rejects invalid per-project profile mappings %#",
    (projectProfiles) => {
      expect(AurotroneSchema.safeParse({ cloudWorkers: { projectProfiles } }).success).toBe(false);
    },
  );

  it("accepts provider-owned settings with SecretRefs and defaults to bundled installation", () => {
    const settings = {
      host: "worker.example.test",
      port: 22,
      user: "aurotrone",
      keyRef: { source: "file", provider: "default", id: "/cloud-workers/development/privateKey" },
    };
    expect(
      AurotroneSchema.parse(cloudProfile({ provider: "static-ssh", settings })).cloudWorkers,
    ).toStrictEqual({
      profiles: { development: { provider: "static-ssh", install: "bundle", settings } },
    });
  });

  it("accepts provider-owned secret maps without admitting plaintext", () => {
    const setupSecrets = {
      registry_token: { source: "store", provider: "default", id: "NPM_TOKEN" },
    };
    expect(
      AurotroneSchema.safeParse(cloudProfile({ provider: "crabbox", settings: { setupSecrets } }))
        .success,
    ).toBe(true);
    expect(AurotroneSchema.safeParse(cloudProfile({ settings: { setupSecrets: {} } })).success).toBe(
      true,
    );
    for (const value of [
      "inline",
      { TOKEN: "inline" },
      { TOKEN: { source: "store", provider: "default", id: "bad-id" } },
    ]) {
      expect(
        AurotroneSchema.safeParse(cloudProfile({ settings: { setupSecrets: value } })).success,
      ).toBe(false);
    }
  });

  it("keeps mirroring implicit and requires a finite retained-disk work window", () => {
    expect(
      AurotroneSchema.parse(cloudProfile({})).cloudWorkers?.profiles?.development,
    ).not.toHaveProperty("workspaceDurability");
    for (const workspaceDurability of [
      { mode: "mirrored" },
      { mode: "retained-disk", computeWindowSeconds: 600 },
    ]) {
      expect(
        AurotroneSchema.parse(cloudProfile({ workspaceDurability })).cloudWorkers?.profiles
          ?.development?.workspaceDurability,
      ).toEqual(workspaceDurability);
    }
    for (const computeWindowSeconds of [undefined, 0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(
        AurotroneSchema.safeParse(
          cloudProfile({ workspaceDurability: { mode: "retained-disk", computeWindowSeconds } }),
        ).success,
      ).toBe(false);
    }
  });

  it("rejects a malformed idle suspend duration", () => {
    expect(AurotroneSchema.safeParse(cloudProfile({ suspendAfter: "-1m" })).success).toBe(false);
  });

  it("rejects non-finite provider settings", () => {
    expect(
      AurotroneSchema.safeParse(cloudProfile({ settings: { timeout: Infinity } })).success,
    ).toBe(false);
  });

  it("rejects nested plaintext provider secrets", () => {
    expect(
      AurotroneSchema.safeParse(cloudProfile({ settings: { auth: { apiKey: "plain-api-key" } } }))
        .success,
    ).toBe(false);
  });
});
