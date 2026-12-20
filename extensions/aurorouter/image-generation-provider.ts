import type { ImageGenerationProvider } from "aurotrone/plugin-sdk/image-generation";
import { createLazyRuntimeModule } from "aurotrone/plugin-sdk/lazy-runtime";
import {
  createProviderOperationDeadline,
  createProviderOperationTimeoutResolver,
} from "aurotrone/plugin-sdk/provider-http";
import {
  AUROROUTER_IMAGE_CAPABILITIES,
  AUROROUTER_IMAGE_TIMEOUT_MS,
  GOOGLE_IMAGE_CAPABILITIES,
  GOOGLE_IMAGE_MODELS,
  isAuroRouterGoogleImageModel,
  isAuroRouterMiniMaxH3ImageModel,
  MINIMAX_H3_IMAGE_CAPABILITIES,
  MINIMAX_H3_IMAGE_MODELS,
  MINIMAX_H3_IMAGE_TIMEOUT_MS,
} from "./image-model-catalog.js";

const loadRuntime = createLazyRuntimeModule(() => import("./image-generation-runtime.js"));

export function buildAuroRouterImageGenerationProvider(): ImageGenerationProvider {
  return {
    id: "aurorouter",
    label: "AuroRouter",
    models: [],
    capabilities: AUROROUTER_IMAGE_CAPABILITIES,
    capabilitiesByModel: {
      ...Object.fromEntries(GOOGLE_IMAGE_MODELS.map((model) => [model, GOOGLE_IMAGE_CAPABILITIES])),
      ...Object.fromEntries(
        MINIMAX_H3_IMAGE_MODELS.map((model) => [model, MINIMAX_H3_IMAGE_CAPABILITIES]),
      ),
    },
    async generateImage(req) {
      req.signal?.throwIfAborted();
      const google = isAuroRouterGoogleImageModel(req.model);
      const minimaxH3 = isAuroRouterMiniMaxH3ImageModel(req.model);
      const defaultTimeoutMs = minimaxH3
        ? MINIMAX_H3_IMAGE_TIMEOUT_MS
        : AUROROUTER_IMAGE_TIMEOUT_MS;
      const deadline = createProviderOperationDeadline({
        timeoutMs: req.timeoutMs ?? defaultTimeoutMs,
        label: google
          ? "AuroRouter Google images"
          : minimaxH3
            ? "AuroRouter MiniMax H3 images"
            : "AuroRouter image generation",
      });
      const runtime = await loadRuntime();
      req.signal?.throwIfAborted();
      const remaining = createProviderOperationTimeoutResolver({
        deadline,
        defaultTimeoutMs:
          google || minimaxH3 ? defaultTimeoutMs : (deadline.timeoutMs ?? defaultTimeoutMs),
      });
      remaining();
      if (google) {
        return runtime.generateAuroRouterGoogleImage(req, remaining);
      }
      if (minimaxH3) {
        return runtime.generateAuroRouterMiniMaxH3Image(req, remaining);
      }
      return runtime.generateAuroRouterImage(req, remaining);
    },
  };
}
