import { buildOutboundMediaLoadOptions } from "aurotrone/plugin-sdk/media-runtime";
import { resolveOutboundMediaAccessForConfig } from "aurotrone/plugin-sdk/outbound-media";
import { getMatrixRuntime } from "../../runtime.js";
import { syncMatrixOwnProfile, type MatrixProfileSyncResult } from "../profile.js";
import { withResolvedActionClient } from "./client.js";
import type { MatrixActionClientOpts } from "./types.js";

export async function updateMatrixOwnProfile(
  opts: MatrixActionClientOpts & {
    displayName?: string;
    avatarUrl?: string;
    avatarPath?: string;
  } = {},
): Promise<MatrixProfileSyncResult> {
  const runtime = getMatrixRuntime();
  return await withResolvedActionClient({ ...opts, readiness: "none" }, async (client) => {
    const userId = await client.getUserId();
    return await syncMatrixOwnProfile({
      client,
      userId,
      displayName: opts.displayName,
      avatarUrl: opts.avatarUrl,
      avatarPath: opts.avatarPath,
      loadAvatarFromUrl: async (url, maxBytes) =>
        await runtime.media.loadWebMedia(
          url,
          buildOutboundMediaLoadOptions({
            maxBytes,
            mediaAccess: resolveOutboundMediaAccessForConfig(opts.cfg),
          }),
        ),
      loadAvatarFromPath: async (path, maxBytes) =>
        await runtime.media.loadWebMedia(path, {
          maxBytes,
          localRoots: opts.mediaLocalRoots,
        }),
    });
  });
}
