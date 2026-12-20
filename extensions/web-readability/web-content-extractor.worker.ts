import type {
  WebContentExtractionRequest,
  WebContentExtractionResult,
} from "aurotrone/plugin-sdk/web-content-extractor";
import { serveWorkerTasks } from "aurotrone/plugin-sdk/worker-task-server";
import { extractReadabilityContent } from "./web-content-extractor.runtime.js";

serveWorkerTasks<WebContentExtractionResult | null, WebContentExtractionRequest>(
  extractReadabilityContent,
);
