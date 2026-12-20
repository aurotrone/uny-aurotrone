import { MAX_IMAGE_BYTES } from "@aurotrone/media-core/constants";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { resolveChatAttachmentFrameBudgetBytes } from "../shared/chat-attachment-frame-budget.js";
import { MAX_PAYLOAD_BYTES } from "./payload-limits.js";

const DEFAULT_CHAT_ATTACHMENT_MAX_MB = 20;
export const MAX_CHAT_VIDEO_UPLOAD_BYTES = 40_000_000;

export function chatVideoUploadLimit(config: AurotroneConfig) {
  return config.agents?.defaults?.mediaMaxMb === undefined
    ? MAX_CHAT_VIDEO_UPLOAD_BYTES
    : Math.min(MAX_CHAT_VIDEO_UPLOAD_BYTES, resolveChatAttachmentMaxBytes(config));
}

const MAX_ADVERTISED_ATTACHMENT_BYTES = resolveChatAttachmentFrameBudgetBytes(MAX_PAYLOAD_BYTES);

export const DEFAULT_CHAT_ATTACHMENT_MAX_BYTES = DEFAULT_CHAT_ATTACHMENT_MAX_MB * 1024 * 1024;

export function resolveChatAttachmentMaxBytes(cfg: AurotroneConfig): number {
  const configured = cfg.agents?.defaults?.mediaMaxMb;
  const mb = configured ?? DEFAULT_CHAT_ATTACHMENT_MAX_MB;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(1, Math.floor(mb * 1024 * 1024)));
}

export function resolveChatAttachmentPolicy(cfg: AurotroneConfig, videoUploads = false) {
  const maxBytes = Math.min(resolveChatAttachmentMaxBytes(cfg), MAX_ADVERTISED_ATTACHMENT_BYTES);
  return {
    maxBytes,
    maxImageBytes: Math.min(maxBytes, MAX_IMAGE_BYTES),
    ...(videoUploads ? { maxVideoUploadBytes: chatVideoUploadLimit(cfg) } : {}),
  };
}
