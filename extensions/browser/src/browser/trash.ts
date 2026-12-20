import path from "node:path";
import { CONFIG_DIR } from "aurotrone/plugin-sdk/text-utility-runtime";

export async function movePathToTrash(targetPath: string): Promise<string> {
  const { movePathToTrash: movePathToTrashWithAllowedRoots } =
    await import("aurotrone/plugin-sdk/browser-config");
  return await movePathToTrashWithAllowedRoots(targetPath, {
    allowedRoots: [path.join(CONFIG_DIR, "browser")],
  });
}
