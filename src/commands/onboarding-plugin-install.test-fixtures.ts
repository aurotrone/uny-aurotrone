import fs from "node:fs/promises";
import path from "node:path";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { ensureOnboardingPluginInstalled } from "./onboarding-plugin-install.js";
import type {
  OnboardingPluginInstallEntry,
  OnboardingPluginInstallOptions,
  OnboardingPluginInstallResult,
} from "./onboarding-plugin-install.types.js";

export function installedPlugin<T extends object>(fields: T) {
  return {
    ok: true,
    pluginId: "demo-plugin",
    targetDir: "/tmp/demo-plugin",
    version: "1.2.3",
    ...fields,
  };
}

export function notInstalled(
  status: "failed" | "skipped" | "timed_out",
  fields: Partial<OnboardingPluginInstallResult> = {},
) {
  return { cfg: {}, installed: false, pluginId: "demo-plugin", status, ...fields };
}

export function installEntry(
  install: OnboardingPluginInstallEntry["install"],
  details: Partial<Omit<OnboardingPluginInstallEntry, "install">> = {},
): OnboardingPluginInstallEntry {
  return { pluginId: "demo-plugin", label: "Demo Plugin", install, ...details };
}

export function installPolicyConfig(): AurotroneConfig {
  return {
    security: {
      installPolicy: {
        enabled: true,
        exec: { source: "exec", command: process.execPath, args: ["-e", "process.exit(1)"] },
      },
    },
  };
}

export function auroHubRecord() {
  return {
    source: "aurohub",
    aurohubUrl: "https://aurohub.ai",
    aurohubPackage: "demo-plugin",
    aurohubFamily: "code-plugin",
    aurohubChannel: "official",
    version: "2026.5.2",
    integrity: "sha256-auropack",
    resolvedAt: "2026-05-02T00:00:00.000Z",
    auropackSha256: "a".repeat(64),
    auropackSpecVersion: 1,
    auropackManifestSha256: "b".repeat(64),
    auropackSize: 4096,
  };
}

export async function localWorkspace(root: string) {
  const workspaceDir = path.join(root, "workspace");
  const pluginDir = path.join(workspaceDir, "plugins", "demo");
  await fs.mkdir(path.join(workspaceDir, ".git"), { recursive: true });
  await fs.mkdir(pluginDir, { recursive: true });
  return { workspaceDir, realPluginDir: await fs.realpath(pluginDir) };
}

export async function bundledDirectory(root: string, pluginId: string) {
  const dir = path.join(root, "dist", "extensions", pluginId);
  await fs.mkdir(dir, { recursive: true });
  return fs.realpath(dir);
}

export function requireCapturedPrompt<T>(captured: T | undefined): T {
  if (!captured) {
    throw new Error("expected captured install prompt");
  }
  return captured;
}

export function firstCall<T extends unknown[]>(mock: { mock: { calls: T[] } }): T {
  return requireCapturedPrompt(mock.mock.calls[0]);
}

export type InstallChoice = "aurohub" | "npm" | "local" | "skip";
export type InstallPrompt = Parameters<OnboardingPluginInstallOptions["prompter"]["select"]>[0];
export type NpmPackInstallCall = Parameters<
  typeof import("../plugins/install.js").installPluginFromNpmPackArchive
>[0];
export type NpmSpecInstallCall = Parameters<
  typeof import("../plugins/install.js").installPluginFromNpmSpec
>[0];
export type AuroHubInstallCall = Parameters<
  typeof import("../plugins/aurohub.js").installPluginFromAuroHub
>[0];

export const skipOption = { value: "skip", label: "Skip for now" };
export function localOption(hint: string) {
  return { value: "local", label: "Use local plugin path", hint };
}

export function runInstall(
  entry: OnboardingPluginInstallOptions["entry"],
  prompter: OnboardingPluginInstallOptions["prompter"],
  options: Partial<Omit<OnboardingPluginInstallOptions, "entry" | "prompter">> = {},
) {
  return ensureOnboardingPluginInstalled({
    cfg: {},
    runtime: {} as never,
    ...options,
    entry,
    prompter,
  });
}
