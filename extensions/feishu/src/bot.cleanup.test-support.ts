import { closeAurotroneStateDatabaseAsync } from "aurotrone/plugin-sdk/sqlite-runtime-testing";
import { afterAll, afterEach, vi } from "vitest";
import { feishuGroupNameCache } from "./bot-group-name-state.js";

afterEach(async () => {
  feishuGroupNameCache.clear();
  await closeAurotroneStateDatabaseAsync();
});

afterAll(() => {
  vi.doUnmock("./reply-dispatcher.js");
  vi.doUnmock("./reasoning-preview.js");
  vi.doUnmock("./send.js");
  vi.doUnmock("./media.js");
  vi.doUnmock("aurotrone/plugin-sdk/media-runtime");
  vi.doUnmock("./client.js");
  vi.doUnmock("./bot-name.js");
  vi.doUnmock("aurotrone/plugin-sdk/conversation-runtime");
  vi.resetModules();
});
