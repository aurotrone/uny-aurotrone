import type { RequirementsMetadata } from "../shared/requirements.js";

export type HookInstallSpec = {
  id?: string;
  kind: "bundled" | "npm" | "git";
  label?: string;
  package?: string;
  repository?: string;
  bins?: string[];
};

export type AurotroneHookMetadata = RequirementsMetadata & {
  always?: boolean;
  hookKey?: string;
  emoji?: string;
  homepage?: string;
  events: string[];
  export?: string;
  install?: HookInstallSpec[];
};

export type ParsedHookFrontmatter = Record<string, string>;

export type Hook = {
  name: string;
  description: string;
  source: "aurotrone-bundled" | "aurotrone-managed" | "aurotrone-workspace" | "aurotrone-plugin";
  pluginId?: string;
  filePath: string;
  baseDir: string;
  handlerPath: string;
};

export type HookSource = Hook["source"];

export type HookEntry = {
  hook: Hook;
  frontmatter: ParsedHookFrontmatter;
  metadata?: AurotroneHookMetadata;
  invocation?: { enabled: boolean };
};

export type HookPolicyEntry = Pick<HookEntry, "metadata"> & {
  hook: Pick<Hook, "name" | "source">;
};
