import path from "node:path";
import { openAurotroneStateDatabase } from "../state/aurotrone-state-db.js";
import { TranscriptsStore } from "./store.js";
import type { TranscriptSessionDescriptor } from "./types.js";

export function createTranscriptLibraryStoreFixture(stateDir: string) {
  const options = { env: { ...process.env, AUROTRONE_STATE_DIR: stateDir } };
  return {
    stateDir,
    store: new TranscriptsStore(path.join(stateDir, "transcripts"), options),
    database: () => openAurotroneStateDatabase(options).db,
  };
}

export function transcriptLibrarySession(
  sessionId: string,
  overrides: Partial<TranscriptSessionDescriptor> = {},
): TranscriptSessionDescriptor {
  return {
    sessionId,
    title: sessionId,
    source: { providerId: "manual-transcript" },
    startedAt: "2026-08-20T10:00:00.000Z",
    ...overrides,
  };
}
