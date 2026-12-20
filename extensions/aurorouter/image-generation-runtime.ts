import {
  inlineOpenAiCompatibleImageUrls,
  parseOpenAiCompatibleImageResponse,
  resolveInlineImageJsonResponseMaxBytes,
  sniffImageMimeType,
  type ImageGenerationRequest,
} from "aurotrone/plugin-sdk/image-generation";
import { resolveGeneratedImageDownloadMaxBytes } from "aurotrone/plugin-sdk/media-generation-runtime";
import { resolveApiKeyForProvider } from "aurotrone/plugin-sdk/provider-auth-runtime";
import { postJsonRequest, readProviderJsonResponse } from "aurotrone/plugin-sdk/provider-http";
import { mergeSsrFPolicies } from "aurotrone/plugin-sdk/ssrf-runtime";
import { asOptionalRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import {
  assertAuroRouterImageResponseOk,
  assertAuroRouterImageLimits,
  fetchAuroRouterImageModels,
  resolveAuroRouterImageHttpContext,
} from "./image-model-catalog.js";

const MAX_EDIT_REQUEST_BYTES = 8 * 1024 * 1024;

export { generateAuroRouterGoogleImage } from "./image-google.js";
export { generateAuroRouterMiniMaxH3Image } from "./image-minimax-h3.js";

export async function generateAuroRouterImage(
  req: ImageGenerationRequest,
  remainingTimeoutMs: () => number,
) {
  const inputImages = req.inputImages ?? [];
  const mode = inputImages.length ? "edit" : "generate";
  if (!req.prompt.trim() || Array.from(req.prompt).length > 32_000) {
    throw new Error("AuroRouter image prompt must contain 1–32000 characters.");
  }
  if (inputImages.length > 16) {
    throw new Error("AuroRouter image editing supports at most 16 reference images.");
  }
  if (inputImages.some((image) => image.buffer.byteLength > 4 * 1024 * 1024)) {
    throw new Error("AuroRouter reference images must not exceed 4 MiB each.");
  }
  if (
    inputImages.reduce((bytes, image) => bytes + 4 * Math.ceil(image.buffer.byteLength / 3), 0) >
    MAX_EDIT_REQUEST_BYTES
  ) {
    throw new Error("AuroRouter image edit request exceeds the 8 MiB JSON size limit.");
  }
  for (const image of inputImages) {
    const detected = sniffImageMimeType(image.buffer, "");
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(detected.mimeType) ||
      image.mimeType !== detected.mimeType
    ) {
      throw new Error("AuroRouter reference images must contain PNG, JPEG or WebP data.");
    }
  }
  const requestedCount = req.count ?? 1;
  if (!Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 10) {
    throw new Error("AuroRouter image count must be an integer from 1 to 10.");
  }
  const options = req.providerOptions;
  if (options && Object.keys(options).some((key) => key !== "openai")) {
    throw new Error("Unsupported AuroRouter image options; only JSON generation is supported.");
  }
  const openai = asOptionalRecord(options?.openai);
  if (
    openai &&
    Object.keys(openai).some(
      (key) => !["background", "moderation", "outputCompression", "user"].includes(key),
    )
  ) {
    throw new Error(
      "Unsupported AuroRouter image option; masks, variations and streaming are not supported.",
    );
  }
  const body: Record<string, unknown> = {
    model: req.model,
    prompt: req.prompt,
    n: requestedCount,
    ...(mode === "edit"
      ? {
          images: inputImages.map((image) => ({
            image_url: "data:" + image.mimeType + ";base64," + image.buffer.toString("base64"),
          })),
        }
      : {}),
  };
  const optional = {
    size: req.size,
    quality: req.quality,
    output_format: req.outputFormat,
    background: req.background ?? openai?.background,
    moderation: openai?.moderation,
    output_compression: openai?.outputCompression,
    user: openai?.user,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) {
      body[key] = value;
    }
  }
  if (mode === "edit" && Buffer.byteLength(JSON.stringify(body)) > MAX_EDIT_REQUEST_BYTES) {
    throw new Error("AuroRouter image edit request exceeds the 8 MiB JSON size limit.");
  }
  req.signal?.throwIfAborted();
  const auth = await resolveApiKeyForProvider({
    provider: "aurorouter",
    cfg: req.cfg,
    agentDir: req.agentDir,
    store: req.authStore,
    modelId: req.model,
    capability: "image",
    signal: req.signal,
  });
  if (!auth.apiKey) {
    throw new Error(
      "AuroRouter key missing. Configure AuroRouter; upstream OpenAI credentials are not used.",
    );
  }
  const context = resolveAuroRouterImageHttpContext(req, auth.apiKey);
  const catalog = await fetchAuroRouterImageModels({
    context,
    timeoutMs: remainingTimeoutMs,
    signal: req.signal,
    ssrfPolicy: req.ssrfPolicy,
  });
  const selected = catalog.find((row) => row.model === req.model && row.modes?.includes(mode));
  if (!selected?.limits) {
    throw new Error(
      "AuroRouter image " +
        mode +
        " is not available for this model in this key's current catalog; check the deployment, image grants and budget.",
    );
  }
  assertAuroRouterImageLimits(req, selected.limits);
  req.signal?.throwIfAborted();
  const headers = new Headers(context.headers);
  headers.set("Content-Type", "application/json");
  const url =
    context.baseUrl.replace(/\/+$/u, "") +
    (mode === "edit" ? "/images/edits" : "/images/generations");
  const { response, release } = await postJsonRequest({
    url,
    headers,
    body,
    fetchFn: fetch,
    timeoutMs: remainingTimeoutMs(),
    signal: req.signal,
    allowPrivateNetwork: context.allowPrivateNetwork,
    ssrfPolicy: mergeSsrFPolicies(req.ssrfPolicy, context.ssrfPolicy),
    dispatcherPolicy: context.dispatcherPolicy,
  });
  try {
    assertAuroRouterImageResponseOk(response, "AuroRouter image generation");
    const count = req.count ?? 1;
    const maxBytes = resolveGeneratedImageDownloadMaxBytes(req.cfg);
    const payload = await readProviderJsonResponse(response, "aurorouter.image-generation", {
      maxBytes: resolveInlineImageJsonResponseMaxBytes(count, maxBytes),
      timeoutMs: remainingTimeoutMs,
    });
    const inline = await inlineOpenAiCompatibleImageUrls(payload, {
      providerId: "aurorouter",
      label: "AuroRouter",
      operation: "AuroRouter image generation",
      providerUrl: url,
      maxDownloads: count,
      maxBytes,
      timeoutMs: remainingTimeoutMs,
      signal: req.signal,
      allowPrivateNetwork: context.allowPrivateNetwork,
      ssrfPolicy: req.ssrfPolicy,
      dispatcherPolicy: context.dispatcherPolicy,
    });
    const images = parseOpenAiCompatibleImageResponse(inline, {
      sniffMimeType: true,
      malformedResponseError: "AuroRouter image generation response malformed",
    });
    if (!images.length || images.length > count) {
      throw new Error("AuroRouter image generation returned an invalid image count.");
    }
    for (const image of images) {
      if (image.buffer.byteLength > maxBytes) {
        throw new Error("AuroRouter generated image exceeds the download size limit.");
      }
      const detected = sniffImageMimeType(image.buffer, "");
      if (!detected.mimeType || image.mimeType !== detected.mimeType) {
        throw new Error("AuroRouter image generation returned invalid image content or MIME type.");
      }
    }
    req.signal?.throwIfAborted();
    return { images, model: req.model };
  } finally {
    void response.body?.cancel().catch(() => undefined);
    await release();
  }
}
