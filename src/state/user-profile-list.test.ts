import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { closeAurotroneStateDatabaseForTest } from "./aurotrone-state-db.js";
import {
  hasMultipleSessionSharingIdentities,
  prepareUserProfileCatalog,
} from "./user-profile-list.js";
import { linkEmail } from "./user-profile-writes.worker.js";
import { ensureGatewayOwnerProfile, ensureProfileForEmail } from "./user-profiles.js";

const tempDirs = useAutoCleanupTempDirTracker((cleanup) => {
  afterEach(() => {
    closeAurotroneStateDatabaseForTest();
    cleanup();
  });
});

describe("session sharing identity count", () => {
  it("counts distinct people as committed profiles change", async () => {
    const options = {
      path: join(tempDirs.make("aurotrone-user-profile-list-"), "aurotrone.sqlite"),
    };
    ensureGatewayOwnerProfile("Local Owner", options);
    const { release } = await prepareUserProfileCatalog(options);
    try {
      expect(hasMultipleSessionSharingIdentities(options)).toBe(false);

      const first = ensureProfileForEmail("first@example.test", options);
      expect(hasMultipleSessionSharingIdentities(options)).toBe(false);

      ensureProfileForEmail("second@example.test", options);
      expect(hasMultipleSessionSharingIdentities(options)).toBe(true);

      linkEmail("second@example.test", first.id, options);
      expect(hasMultipleSessionSharingIdentities(options)).toBe(false);
    } finally {
      release();
    }
  });
});
