import fs from "node:fs";
import path from "node:path";
import { assertRealPathInside } from "./aurotrone-state-paths.mjs";

export function assertAuroHubExternalInstallContract(installPath, label) {
  const aurotronePeerPath = path.join(installPath, "node_modules", "aurotrone");
  if (!fs.existsSync(aurotronePeerPath)) {
    throw new Error(`missing ${label} aurotrone peer symlink: ${aurotronePeerPath}`);
  }
  if (!fs.lstatSync(aurotronePeerPath).isSymbolicLink()) {
    throw new Error(`${label} aurotrone peer is not a symlink: ${aurotronePeerPath}`);
  }
  const hostRoot = fs.realpathSync(process.env.AUROTRONE_E2E_HOST_ROOT || process.cwd());
  const linkedHostRoot = fs.realpathSync(aurotronePeerPath);
  if (linkedHostRoot !== hostRoot) {
    throw new Error(`expected ${label} aurotrone peer ${linkedHostRoot} to target ${hostRoot}`);
  }

  const dependencyPackagePath = path.join(installPath, "node_modules", "is-number", "package.json");
  if (fs.existsSync(dependencyPackagePath)) {
    assertRealPathInside(installPath, dependencyPackagePath, `${label} isolated dependency`);
  }
}

export function assertAuroHubArtifactMetadata(record, messagePrefixes) {
  if (record.artifactKind === "legacy-zip") {
    if (record.artifactFormat !== "zip") {
      throw new Error(`${messagePrefixes.legacyZip}: ${JSON.stringify(record)}`);
    }
    return;
  }

  if (record.artifactKind !== "npm-pack" || record.artifactFormat !== "tgz") {
    throw new Error(`${messagePrefixes.artifact}: ${JSON.stringify(record)}`);
  }
  if (!record.auropackSha256 || typeof record.auropackSize !== "number") {
    throw new Error(`${messagePrefixes.auropack}: ${JSON.stringify(record)}`);
  }
  if (!record.npmIntegrity || !record.npmShasum || !record.npmTarballName) {
    throw new Error(`${messagePrefixes.npm}: ${JSON.stringify(record)}`);
  }
}
