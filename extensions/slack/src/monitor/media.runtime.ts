import { createSubsystemLogger } from "aurotrone/plugin-sdk/runtime-env";

export const slackMediaLog = createSubsystemLogger("gateway/channels/slack").child("media");
export { fetchWithRuntimeDispatcher } from "aurotrone/plugin-sdk/runtime-fetch";
export type { FetchLike } from "aurotrone/plugin-sdk/media-runtime";
export { captureChannelReadAuthority } from "aurotrone/plugin-sdk/fetch-runtime";
export {
  MediaFetchError,
  saveRemoteMedia,
  unlinkIfExists,
} from "aurotrone/plugin-sdk/media-runtime";
