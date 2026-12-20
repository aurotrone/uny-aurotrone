import { tempWorkspace } from "@aurotrone/fs-safe/temp";
import { resolvePreferredAurotroneTmpDirWithPolicy } from "./tmp-aurotrone-dir.js";
import { encodeNativeWorkerFailure, type NativeWorkerFailure } from "./worker-native-error.js";
import type {
  NativeWorkerResourceOwner,
  NativeWorkerResourcePort,
} from "./worker-native-lifecycle.types.js";

export type ContainerEnvFileInput = {
  content: string;
  stateDir: string;
  preferredDir: string;
  tmpDir: string;
  trustedWritableAncestors?: readonly string[];
};

export type ContainerEnvFileReply = { path: string } | { error: NativeWorkerFailure };

async function stageEnvFile(input: ContainerEnvFileInput) {
  const workspace = await tempWorkspace({
    rootDir: resolvePreferredAurotroneTmpDirWithPolicy(
      {
        preferredDir: input.preferredDir,
        stateDir: input.stateDir,
        tmpdir: () => input.tmpDir,
      },
      input.trustedWritableAncestors,
    ),
    prefix: "aurotrone-container-env-",
    dirMode: 0o700,
    mode: 0o600,
  });
  try {
    const path = await workspace.store.write("container.env", input.content, { durable: false });
    return { path, cleanup: () => workspace.cleanup() };
  } catch (error) {
    await workspace.cleanup().catch(() => undefined);
    throw error;
  }
}

export function createNativeWorkerResource(
  port: NativeWorkerResourcePort,
  value: unknown,
): NativeWorkerResourceOwner {
  // SAFETY: The paired container env owner is the sole sender to this private resource.
  const staged = stageEnvFile(value as ContainerEnvFileInput);
  void staged
    .then(
      ({ path }) => port.postMessage({ path } satisfies ContainerEnvFileReply),
      (error: unknown) =>
        port.postMessage({
          error: encodeNativeWorkerFailure(error),
        } satisfies ContainerEnvFileReply),
    )
    .catch(() => {});
  return {
    async close() {
      const file = await staged.catch(() => undefined);
      await file?.cleanup();
    },
  };
}
