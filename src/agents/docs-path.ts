import fs from "node:fs/promises";
import path from "node:path";
import { resolveAurotronePackageRoot } from "../infra/aurotrone-root.js";
import { isPathInside } from "../infra/path-guards.js";
import { resolveSandboxPathMapping } from "./path-policy.js";
import { resolveSandboxReferencePath } from "./sandbox/fs-bridge.js";
import type { SandboxContext } from "./sandbox/types.js";

export const AUROTRONE_DOCS_URL = "https://docs.aurotrone.ai";
export const AUROTRONE_SOURCE_URL = "https://github.com/aurotrone/aurotrone";

type ResolveAurotroneReferencePathParams = {
  workspaceDir?: string;
  argv1?: string;
  cwd?: string;
  moduleUrl?: string;
  sandbox?: Pick<SandboxContext, "enabled" | "fsBridge"> | null;
};

export async function resolveAurotroneReferencePaths(
  params: ResolveAurotroneReferencePathParams,
): Promise<{
  docsPath: string | null;
  sourcePath: string | null;
}> {
  const resolveReference = async (directory: string, marker: string) => {
    try {
      await fs.access(path.join(directory, marker));
      if (!params.sandbox?.enabled) {
        return directory;
      }
      const hostPath = await fs.realpath(directory);
      const bridge = params.sandbox.fsBridge;
      if (!bridge) {
        return null;
      }
      const mappings = bridge.pathMappings;
      const resolved = await resolveSandboxReferencePath(bridge, {
        filePath: mappings ? directory : hostPath,
      });
      const mapped = mappings ? resolveSandboxPathMapping(mappings, resolved.containerPath) : null;
      const backingPath = mappings ? mapped?.hostPath : resolved.hostPath;
      return backingPath &&
        (await fs.realpath(backingPath)) === hostPath &&
        (!mapped || isPathInside(await fs.realpath(mapped.mapping.hostRoot), hostPath))
        ? resolved.containerPath
        : null;
    } catch {
      return null;
    }
  };
  const packageRoot = await resolveAurotronePackageRoot(params);
  const workspaceDir = params.workspaceDir?.trim();
  return {
    docsPath:
      (workspaceDir
        ? await resolveReference(path.join(workspaceDir, "docs"), "docs.json")
        : null) ??
      (packageRoot ? await resolveReference(path.join(packageRoot, "docs"), "docs.json") : null),
    sourcePath: packageRoot ? await resolveReference(packageRoot, ".git") : null,
  };
}
