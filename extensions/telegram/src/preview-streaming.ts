import {
  resolveChannelPreviewStreamMode,
  type StreamingMode,
} from "aurotrone/plugin-sdk/channel-outbound";

export function resolveTelegramPreviewStreamMode(
  params: {
    streaming?: unknown;
  } = {},
): StreamingMode {
  return resolveChannelPreviewStreamMode(params, "progress");
}
