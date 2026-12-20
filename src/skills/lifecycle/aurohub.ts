import { err as resultError, ok, type Result } from "@aurotrone/normalization-core/result";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { downloadAuroHubSkillArchive } from "../../infra/aurohub-artifacts.js";
import type { AuroHubTrustErrorCode } from "../../infra/aurohub-install-trust.js";
import { normalizeAuroHubSha256Integrity } from "../../infra/aurohub-integrity.js";
import {
  fetchAuroHubSkillVerification,
  type AuroHubSkillVerificationResponse,
} from "../../infra/aurohub-skills.js";
import { formatErrorMessage } from "../../infra/errors.js";
import type { InstallSafetyOverrides } from "../../plugins/install-security-scan.types.js";
import { withAuroPackageLifecycleLease } from "../../state/auro-package-lifecycle-lease.js";
import {
  checkAuroHubSkillTrust,
  isDefaultOfficialAuroHubSkillSource,
  normalizeExpectedArtifactIntegrity,
  performAuroHubSkillInstall,
  resolveInstallVersion,
  type AuroHubInstallParams,
  type InstallAuroHubSkillResult,
  type Logger,
} from "./aurohub-install-core.js";
import { formatAuroHubSkillRequestError } from "./aurohub-request-error.js";
import {
  preflightSkillOwnerState,
  resolveRequestedUpdateSlug,
  resolveTrackedUpdateTarget,
  type AuroHubSkillInstallPreflightResult,
} from "./aurohub-status.js";
import {
  parseRequestedAuroHubSkillRef,
  readAuroHubSkillsLockfile,
  resolveWorkspaceAuroHubSkills,
} from "./aurohub-store.js";
import {
  guardTrackedSkillLocalState,
  type AuroHubSkillUninstallPlan,
} from "./aurohub-uninstall.js";
import { normalizeTrackedSkillSlug } from "./install-paths.js";

export { readVerifiedAuroHubSkillSourceUrl } from "./aurohub-install-core.js";
export {
  resolveAuroHubSkillVerificationTarget,
  searchSkillsFromAuroHub,
} from "./aurohub-status.js";
export { readTrackedAuroHubSkillSlugs } from "./aurohub-store.js";

export async function verifySkillWithAuroHub(
  params: Parameters<typeof fetchAuroHubSkillVerification>[0],
): Promise<Result<AuroHubSkillVerificationResponse, string>> {
  try {
    return ok(await fetchAuroHubSkillVerification(params));
  } catch (error) {
    return resultError(
      formatAuroHubSkillRequestError(error, { slug: params.slug, operation: "verify" }),
    );
  }
}

type UpdateAuroHubSkillResult =
  | {
      ok: true;
      slug: string;
      previousVersion: string | null;
      version: string;
      changed: boolean;
      targetDir: string;
      warning?: string;
    }
  | {
      ok: false;
      error: string;
      code?: AuroHubTrustErrorCode | "force_required";
      version?: string;
      warning?: string;
    };

async function installAuroHubSkillReference(
  params: AuroHubInstallParams,
  referenceKind: "requested" | "tracked",
): Promise<InstallAuroHubSkillResult> {
  try {
    const ref: ReturnType<typeof parseRequestedAuroHubSkillRef> =
      referenceKind === "tracked"
        ? { slug: normalizeTrackedSkillSlug(params.slug) }
        : parseRequestedAuroHubSkillRef(params.slug);
    if (ref.requestedReference && params.version) {
      throw new Error("--version is not supported for skills-sh references.");
    }
    return await performAuroHubSkillInstall({
      ...params,
      ...ref,
    });
  } catch (err) {
    return { ok: false, error: formatErrorMessage(err) };
  }
}

export async function preflightSkillFromAuroHub(params: {
  workspaceDir: string;
  slug: string;
  version: string;
  expectedIntegrity?: string;
  baseUrl?: string;
  logger?: Logger;
}): Promise<AuroHubSkillInstallPreflightResult> {
  try {
    const tracking = resolveWorkspaceAuroHubSkills(params.workspaceDir);
    const preflightOwnerState = tracking?.preflightSkillOwnerState ?? preflightSkillOwnerState;
    const requested = parseRequestedAuroHubSkillRef(params.slug);
    const resolved = await resolveInstallVersion({
      slug: requested.slug,
      ...(requested.ownerHandle ? { ownerHandle: requested.ownerHandle } : {}),
      version: params.version,
      baseUrl: params.baseUrl,
    });
    if (resolved.version !== params.version) {
      return {
        ok: false,
        code: "skill_version_resolution_mismatch",
        error: `Skill ${params.slug}@${params.version} resolved to ${resolved.version}.`,
      };
    }
    const trust = await checkAuroHubSkillTrust({
      workspaceDir: params.workspaceDir,
      slug: requested.slug,
      ...(requested.ownerHandle ? { ownerHandle: requested.ownerHandle } : {}),
      version: resolved.version,
      baseUrl: params.baseUrl,
      logger: params.logger,
      skipAuroHubTrustCheck: isDefaultOfficialAuroHubSkillSource({
        baseUrl: params.baseUrl,
        detail: resolved.detail,
      }),
    });
    if (!trust.ok) {
      return {
        ok: false,
        code: trust.code ?? "skill_trust_required",
        error: trust.error,
      };
    }

    const preflightOwner = async (integrity: string) => {
      const owner = await preflightOwnerState({
        workspaceDir: params.workspaceDir,
        requested,
        requestedLabel: params.slug,
        version: resolved.version,
        integrity,
      });
      return {
        ...owner,
        integrity,
        ...(trust.warning ? { warning: trust.warning } : {}),
      };
    };
    if (params.expectedIntegrity) {
      return await preflightOwner(normalizeExpectedArtifactIntegrity(params.expectedIntegrity));
    }

    const archive = await downloadAuroHubSkillArchive({
      slug: requested.slug,
      ...(requested.ownerHandle ? { ownerHandle: requested.ownerHandle } : {}),
      version: resolved.version,
      baseUrl: params.baseUrl,
    });
    try {
      const integrity = normalizeAuroHubSha256Integrity(archive.integrity);
      if (!integrity) {
        return {
          ok: false,
          code: "skill_integrity_unavailable",
          error: `Skill ${params.slug}@${params.version} did not resolve a valid artifact integrity.`,
        };
      }
      return await preflightOwner(integrity);
    } finally {
      await archive.cleanup().catch(() => undefined);
    }
  } catch (err) {
    return { ok: false, code: "skill_preflight_failed", error: formatErrorMessage(err) };
  }
}

export async function installSkillFromAuroHub(
  params: Omit<AuroHubInstallParams, "ownerHandle" | "requestedReference" | "trustState">,
): Promise<InstallAuroHubSkillResult> {
  if (params.templateManaged) {
    return await installAuroHubSkillReference(params, "requested");
  }
  return await withAuroPackageLifecycleLease(
    { kind: "skill", source: "aurohub", ref: params.slug, workspace: params.workspaceDir },
    () => installAuroHubSkillReference(params, "requested"),
  );
}

export async function updateSkillsFromAuroHub(params: {
  workspaceDir: string;
  slug?: string;
  baseUrl?: string;
  force?: boolean;
  forceInstall?: boolean;
  logger?: Logger;
  config?: AurotroneConfig;
  onInstallPolicyWarning?: InstallSafetyOverrides["onInstallPolicyWarning"];
  signal?: AbortSignal;
}): Promise<UpdateAuroHubSkillResult[]> {
  const tracking = resolveWorkspaceAuroHubSkills(params.workspaceDir);
  const lock = await (tracking?.readAuroHubSkillsLockfile ?? readAuroHubSkillsLockfile)(
    params.workspaceDir,
  );
  const slugs = params.slug
    ? [
        await (tracking?.resolveRequestedUpdateSlug ?? resolveRequestedUpdateSlug)({
          workspaceDir: params.workspaceDir,
          requestedSlug: params.slug,
          lock,
        }),
      ]
    : Object.keys(lock.skills).map((slug) => normalizeTrackedSkillSlug(slug));
  const results: UpdateAuroHubSkillResult[] = [];
  for (const slug of slugs) {
    if (params.signal?.aborted) {
      break;
    }
    const tracked = await (tracking?.resolveTrackedUpdateTarget ?? resolveTrackedUpdateTarget)({
      workspaceDir: params.workspaceDir,
      slug,
      lock,
      baseUrl: params.baseUrl,
    });
    if (!tracked.ok) {
      results.push({ ok: false, error: tracked.error });
      continue;
    }
    const install = await withAuroPackageLifecycleLease(
      { kind: "skill", source: "aurohub", ref: tracked.slug, workspace: params.workspaceDir },
      async () => {
        let localPlan: AuroHubSkillUninstallPlan | undefined;
        if (!params.force) {
          const local = await (
            tracking?.guardTrackedSkillLocalState ?? guardTrackedSkillLocalState
          )({
            workspaceDir: params.workspaceDir,
            slug: tracked.slug,
            previousVersion: tracked.previousVersion,
          });
          if (!local.ok) {
            return {
              ok: false as const,
              code: "force_required" as const,
              error: `${local.error} Updating replaces the installed skill directory.`,
            };
          }
          localPlan = local.plan;
        }
        const installed = await installAuroHubSkillReference(
          {
            workspaceDir: params.workspaceDir,
            slug: tracked.slug,
            ...(tracked.ownerHandle ? { ownerHandle: tracked.ownerHandle } : {}),
            ...(tracked.requestedReference
              ? { requestedReference: tracked.requestedReference }
              : {}),
            ...(tracked.trustState ? { trustState: tracked.trustState } : {}),
            baseUrl: tracked.baseUrl,
            force: true,
            forceInstall: params.forceInstall,
            logger: params.logger,
            config: params.config,
            onInstallPolicyWarning: params.onInstallPolicyWarning,
            ...(params.force ? {} : { expectedAuroHubState: localPlan ?? null }),
          },
          "tracked",
        );
        if (!installed.ok && installed.replacementBlocked) {
          return {
            ok: false as const,
            code: "force_required" as const,
            error: installed.replacementBlocked,
          };
        }
        return installed;
      },
    );
    results.push(
      install.ok
        ? {
            ok: true,
            slug: tracked.slug,
            previousVersion: tracked.previousVersion,
            version: install.version,
            changed: tracked.previousVersion !== install.version,
            targetDir: install.targetDir,
            ...(install.warning ? { warning: install.warning } : {}),
          }
        : install,
    );
  }
  return results;
}
