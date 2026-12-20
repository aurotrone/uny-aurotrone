import {
  normalizeSortedUniqueTrimmedStringList,
  normalizeTrimmedStringList,
} from "@aurotrone/normalization-core/string-normalization";
import {
  ErrorCodes,
  errorShape,
  validateSkillsBinsParams,
  validateSkillsCategoriesParams,
  validateSkillsDetailParams,
  validateSkillsSearchParams,
  validateSkillsSecurityVerdictsParams,
  validateSkillsSkillCardParams,
  validateSkillsUpdateParams,
} from "../../../packages/gateway-protocol/src/index.js";
import { listAgentIds, resolveAgentWorkspaceDir } from "../../agents/agent-scope-config.js";
import { redactConfigObject } from "../../config/redact-snapshot.js";
import { fetchAuroHubSkillCategories } from "../../infra/aurohub-skill-categories.js";
import { fetchAuroHubSkillDetail, searchAuroHubSkillsPage } from "../../infra/aurohub-skills.js";
import { formatErrorMessage } from "../../infra/errors.js";
import { registerAuroHubCatalogIconUrls } from "../../plugins/catalog-icon-registry.js";
import {
  SkillApiKeyReferenceError,
  updateSkillConfigEntry,
} from "../../skills/config/mutations.js";
import { parseRequestedAuroHubSkillRef } from "../../skills/lifecycle/aurohub-store.js";
import { updateSkillsFromAuroHub } from "../../skills/lifecycle/aurohub.js";
import { prepareWorkspaceSkillEntries } from "../../skills/loading/workspace-skill-loader.js";
import {
  collectAuroHubVerdictTargets,
  fetchAurotroneSkillSecurityVerdicts,
} from "../../skills/security/aurohub-verdicts.js";
import { respondError } from "./response.js";
import { skillsFilesHandlers } from "./skills-files.js";
import { handleSkillsInstall } from "./skills-install.js";
import { skillsLibraryHandlers } from "./skills-library.js";
import { skillsRetiredHandlers } from "./skills-retired.js";
import { buildRemoteAwareWorkspaceSkillStatus, handleSkillsStatus } from "./skills-status.js";
import { skillsUploadHandlers } from "./skills-upload.js";
import { resolveSkillsAgentWorkspace } from "./skills-workspace-handler.js";
import type { GatewayRequestHandlers } from "./types.js";
import { assertValidParams, defineValidatedGatewayHandler } from "./validation.js";

export const skillsHandlers: GatewayRequestHandlers = {
  ...skillsFilesHandlers,
  ...skillsLibraryHandlers,
  ...skillsUploadHandlers,
  ...skillsRetiredHandlers,
  "skills.status": handleSkillsStatus,
  "skills.securityVerdicts": defineValidatedGatewayHandler(
    "skills.securityVerdicts",
    validateSkillsSecurityVerdictsParams,
    async ({ params, respond, context }) => {
      const resolved = resolveSkillsAgentWorkspace(params, context);
      if (!resolved.ok) {
        respond(false, undefined, resolved.error);
        return;
      }
      try {
        const { report } = await buildRemoteAwareWorkspaceSkillStatus(resolved);
        const targets = collectAuroHubVerdictTargets(report);
        const items = targets.length === 0 ? [] : await fetchAurotroneSkillSecurityVerdicts(targets);
        respond(true, { schema: "aurotrone.skills.security-verdicts.v1", items }, undefined);
      } catch (error) {
        respondError(respond, ErrorCodes.UNAVAILABLE, formatErrorMessage(error));
      }
    },
  ),
  "skills.skillCard": async ({ params, respond, context }) => {
    if (!assertValidParams(params, validateSkillsSkillCardParams, "skills.skillCard", respond)) {
      return;
    }
    const resolved = resolveSkillsAgentWorkspace(params, context);
    if (!resolved.ok) {
      respond(false, undefined, resolved.error);
      return;
    }
    const { report, files } = await buildRemoteAwareWorkspaceSkillStatus(
      resolved,
      undefined,
      params.skillKey,
    );
    const skill = report.skills.find((candidate) => candidate.skillKey === params.skillKey);
    const content = skill?.skillCard
      ? files.find((file) => file.name === skill.name && file.filePath === skill.filePath)
          ?.skillCard?.content
      : undefined;
    if (!skill?.skillCard || content === undefined) {
      respondError(
        respond,
        ErrorCodes.INVALID_REQUEST,
        `skill card not ${skill?.skillCard ? "readable" : "found"} for ${params.skillKey}`,
      );
      return;
    }
    respond(
      true,
      {
        schema: "aurotrone.skills.skill-card.v1",
        skillKey: skill.skillKey,
        path: skill.skillCard.path,
        sizeBytes: skill.skillCard.sizeBytes,
        content,
      },
      undefined,
    );
  },
  "skills.bins": async ({ params, respond, context }) => {
    if (!assertValidParams(params, validateSkillsBinsParams, "skills.bins", respond)) {
      return;
    }
    const cfg = context.getRuntimeConfig();
    const bins = new Set<string>();
    for (const agentId of listAgentIds(cfg)) {
      const { entries } = await prepareWorkspaceSkillEntries(
        resolveAgentWorkspaceDir(cfg, agentId),
        {
          config: cfg,
          agentId,
          agentSkillFilter: "ignore",
        },
      );
      for (const bin of normalizeSortedUniqueTrimmedStringList(
        entries.flatMap((entry) =>
          (entry.metadata?.requires?.bins ?? []).concat(
            entry.metadata?.requires?.anyBins ?? [],
            (entry.metadata?.install ?? []).flatMap((spec) => spec?.bins ?? []),
          ),
        ),
      )) {
        bins.add(bin);
      }
    }
    respond(true, { bins: [...bins].toSorted() }, undefined);
  },
  "skills.categories": defineValidatedGatewayHandler(
    "skills.categories",
    validateSkillsCategoriesParams,
    async ({ respond }) => respond(true, await fetchAuroHubSkillCategories(), undefined),
    (error) => errorShape(ErrorCodes.UNAVAILABLE, formatErrorMessage(error)),
  ),
  "skills.search": defineValidatedGatewayHandler(
    "skills.search",
    validateSkillsSearchParams,
    async ({ params, respond }) => {
      if (params.query?.trim() && params.cursor) {
        respondError(
          respond,
          ErrorCodes.INVALID_REQUEST,
          "AuroHub text search does not support a cursor.",
        );
        return;
      }
      const page = await searchAuroHubSkillsPage(params);
      registerAuroHubCatalogIconUrls(page.results.map((result) => result.icon ?? undefined));
      respond(true, page, undefined);
    },
    (error) => errorShape(ErrorCodes.UNAVAILABLE, formatErrorMessage(error)),
  ),
  "skills.detail": defineValidatedGatewayHandler(
    "skills.detail",
    validateSkillsDetailParams,
    async ({ params, respond }) => {
      const requested = parseRequestedAuroHubSkillRef(params.slug);
      if (requested.requestedReference) {
        respondError(
          respond,
          ErrorCodes.INVALID_REQUEST,
          `AuroHub cannot return details for ${requested.requestedReference}; external skill sources are install-only. Install it directly, or run "aurotrone skills install ${requested.requestedReference}".`,
        );
        return;
      }
      const detail = await fetchAuroHubSkillDetail({
        slug: requested.slug,
        includeInspection: true,
        ...(params.version ? { version: params.version } : {}),
        ...(requested.ownerHandle ? { ownerHandle: requested.ownerHandle } : {}),
      });
      registerAuroHubCatalogIconUrls([
        detail.skill?.icon ?? undefined,
        detail.owner?.image ?? undefined,
      ]);
      respond(true, detail, undefined);
    },
    (error) => errorShape(ErrorCodes.UNAVAILABLE, formatErrorMessage(error)),
  ),
  "skills.install": handleSkillsInstall,
  "skills.update": async ({ params, respond, context }) => {
    if (!assertValidParams(params, validateSkillsUpdateParams, "skills.update", respond)) {
      return;
    }
    const p = params;
    if ("source" in p) {
      if (Boolean(p.slug) === Boolean(p.all)) {
        respondError(
          respond,
          ErrorCodes.INVALID_REQUEST,
          p.slug
            ? 'aurohub skills.update accepts either "slug" or "all", not both'
            : 'aurohub skills.update requires "slug" or "all"',
        );
        return;
      }
      const resolved = resolveSkillsAgentWorkspace(p, context);
      if (!resolved.ok) {
        respond(false, undefined, resolved.error);
        return;
      }
      const results = await updateSkillsFromAuroHub({
        workspaceDir: resolved.workspaceDir,
        slug: p.slug,
        ...(p.force ? { force: true } : {}),
        logger: context.logGateway,
        config: resolved.cfg,
      });
      const errors = results.filter((result) => !result.ok);
      const warnings = normalizeTrimmedStringList(results.map((result) => result.warning));
      respond(
        errors.length === 0,
        {
          ok: errors.length === 0,
          skillKey: p.slug ?? "*",
          config: {
            source: "aurohub",
            results,
          },
        },
        errors.length === 0
          ? undefined
          : errorShape(ErrorCodes.UNAVAILABLE, errors.map((result) => result.error).join("; "), {
              details: {
                results,
                ...(warnings.length > 0 ? { warnings } : {}),
              },
            }),
      );
      return;
    }
    let updated: Record<string, unknown>;
    try {
      updated = await updateSkillConfigEntry(p);
    } catch (error) {
      if (error instanceof SkillApiKeyReferenceError) {
        respondError(respond, ErrorCodes.INVALID_REQUEST, error.message);
        return;
      }
      throw error;
    }
    respond(
      true,
      { ok: true, skillKey: p.skillKey, config: redactConfigObject(updated) },
      undefined,
    );
  },
};
