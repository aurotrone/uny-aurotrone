import type { IncomingMessage, ServerResponse } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import { getRuntimeConfig } from "../config/io.js";
import type { GatewayOperatorRoleDefinition } from "../config/types.gateway.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { resolveHostAccountName } from "../infra/host-account-name.js";
import { isOperatorAuthorityUnavailable } from "../infra/operator-authority-error.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { intersectOperatorScopes } from "../shared/operator-scope-compat.js";
import { prepareUserProfileRoleAuthority } from "../state/user-channel-identity-operations.js";
import {
  captureResidentUserProfileAccess,
  prepareUserProfileCatalog,
  projectUserProfileDisplay,
} from "../state/user-profile-list.js";
import {
  ensureCanonicalGatewayOwnerProfile,
  ensureCanonicalUserProfileForEmail,
  ensureCanonicalDelegatedUserProfile,
  ensureCanonicalUserProfileForAurotroneIdIdentity,
  ensureCanonicalUserProfileForTailscaleIdentity,
} from "../state/user-profile-writes.js";
import type { GatewayAuthResult } from "./auth.js";
import { shouldUseGatewayOwnerProfile } from "./gateway-owner-profile.js";
import { createAuthenticatedGitHubIdentitySync } from "./github-user-identity.js";
import {
  getRemoteControlUiIngressContext,
  assertRemoteControlUiIngressCurrent,
} from "./ingress-attribution.js";
import { resolveAurotroneIdOwnerProfile } from "./aurotrone-id/owner-account.js";
import {
  isAurotroneIdTunnelPrincipalCurrent,
  aurotroneIdSubjectRolePolicy,
  aurotroneIdTunnelRolePolicy,
  type AurotroneIdTunnelPrincipal,
} from "./aurotrone-id/tunnel-principal.js";
import {
  GatewayOperatorAccessDeniedError,
  hasGatewayOperatorAccessPolicies,
  resolveGatewayOperatorAccessAuthority,
} from "./operator-access-policy.js";
import type { GatewayOperatorAccessAuthority } from "./operator-access-policy.types.js";
import {
  isNamedOperatorRoleEnforcementEnabled,
  operatorRoleSubject,
} from "./operator-role-enforcement.js";
import { resolveOperatorRolePolicyForAssignment } from "./operator-role-policy.js";
import { resolveBrowserOriginPolicy } from "./origin-check.js";
import type { GatewayClient, GatewayOperatorRoleActor } from "./server-methods/shared-types.js";
import { isGatewayDelegationCurrent } from "./trusted-proxy-delegation.js";
import { syncTrustedProxyGitCoauthor } from "./trusted-proxy-git-coauthor.js";
import { formatForLog } from "./ws-log.js";

const profileLog = createSubsystemLogger("gateway/user-profiles");

export type AuthenticatedHttpUserProfile = {
  personProfileId?: string;
  authenticatedUserProfile?: GatewayClient["authenticatedUserProfile"];
  aurotroneIdPrincipal?: AurotroneIdTunnelPrincipal;
  preparedSessionProfile?: GatewayClient["preparedSessionProfile"];
  operatorRolePolicy?: GatewayOperatorRoleDefinition;
  operatorAccessAuthority?: GatewayOperatorAccessAuthority | null;
  operatorRoleActor?: GatewayOperatorRoleActor;
  pairedDeviceAccess?: import("./person-device-token.js").PairedDeviceAccess;
  hasCurrentProfileAuthority?: () => boolean;
};

type HttpUserProfileAuthResult =
  | { ok: true; profile: AuthenticatedHttpUserProfile }
  | { ok: false; authResult: GatewayAuthResult };

function failedHttpProfileAuthentication(error?: unknown): HttpUserProfileAuthResult {
  return {
    ok: false,
    authResult: {
      ok: false,
      reason: isOperatorAuthorityUnavailable(error)
        ? "operator_access_unavailable"
        : error instanceof GatewayOperatorAccessDeniedError
          ? "operator_access_denied"
          : "user_profile_unavailable",
    },
  };
}

function withAurotroneIdPrincipal(
  profile: AuthenticatedHttpUserProfile,
  principal: AurotroneIdTunnelPrincipal,
): AuthenticatedHttpUserProfile {
  const rolePolicy = aurotroneIdTunnelRolePolicy(principal);
  const hasCurrentProfileAuthority = profile.hasCurrentProfileAuthority;
  return {
    ...profile,
    aurotroneIdPrincipal: principal,
    ...(rolePolicy ? { operatorRolePolicy: rolePolicy } : {}),
    hasCurrentProfileAuthority: () =>
      hasCurrentProfileAuthority?.() !== false && isAurotroneIdTunnelPrincipalCurrent(principal),
  };
}

export async function checkAuthenticatedHttpUserProfile(
  params: Parameters<typeof resolveAuthenticatedHttpUserProfile>[0],
): Promise<HttpUserProfileAuthResult> {
  try {
    const profile = await resolveAuthenticatedHttpUserProfile(params);
    const principal =
      params.authResult.method === "trusted-proxy" ? params.authResult.aurotroneId : undefined;
    return { ok: true, profile: principal ? withAurotroneIdPrincipal(profile, principal) : profile };
  } catch (error) {
    return failedHttpProfileAuthentication(error);
  }
}

export function checkHttpCookieUserProfile(
  cfg: AurotroneConfig,
  profileId: string | undefined,
): HttpUserProfileAuthResult {
  if (
    !profileId &&
    (isNamedOperatorRoleEnforcementEnabled(cfg) || hasGatewayOperatorAccessPolicies(cfg))
  ) {
    return failedHttpProfileAuthentication();
  }
  if (!profileId) {
    return { ok: true, profile: {} };
  }
  try {
    return { ok: true, profile: resolveHttpProfile(profileId, cfg) };
  } catch (error) {
    return failedHttpProfileAuthentication(error);
  }
}

export async function prepareHttpUserProfileCatalog(res: ServerResponse): Promise<boolean> {
  if (res.writableEnded || res.destroyed) {
    return false;
  }
  let catalog: Awaited<ReturnType<typeof prepareUserProfileCatalog>>;
  try {
    catalog = await prepareUserProfileCatalog();
  } catch {
    return false;
  }
  const release = () => {
    res.off("finish", release);
    res.off("close", release);
    catalog.release();
  };
  if (res.writableEnded || res.destroyed) {
    release();
    return false;
  }
  res.once("finish", release);
  res.once("close", release);
  return true;
}

export function usesSharedSecretGatewayMethod(
  method: GatewayAuthResult["method"] | undefined,
): boolean {
  return method === "token" || method === "password";
}

export async function resolveAuthenticatedHttpUserProfile(params: {
  authResult: GatewayAuthResult;
  cfg: AurotroneConfig;
  getRuntimeConfig?: () => AurotroneConfig;
  req: IncomingMessage;
  res?: ServerResponse;
}): Promise<AuthenticatedHttpUserProfile> {
  const ingress = getRemoteControlUiIngressContext(params.req);
  if (ingress) {
    assertRemoteControlUiIngressCurrent(ingress);
    const principal = ingress.resolvePrincipal();
    return {
      ...(principal.principal.kind !== "owner"
        ? { personProfileId: principal.principal.profileId }
        : {}),
      authenticatedUserProfile: principal.authenticatedUserProfile,
      aurotroneIdPrincipal: principal.aurotroneIdPrincipal,
      preparedSessionProfile: principal.preparedSessionProfile,
      operatorRolePolicy: principal.operatorRolePolicy,
      operatorRoleActor: principal.operatorRoleActor,
      operatorAccessAuthority: principal.operatorAccessAuthority,
    };
  }
  const readAdmissionPolicy = (cfg: AurotroneConfig) => ({
    auth: { ...cfg.gateway?.auth, identityScopes: undefined },
    roles: cfg.gateway?.roles,
    trustedProxies: cfg.gateway?.trustedProxies,
    allowRealIpFallback: cfg.gateway?.allowRealIpFallback,
    browserOrigin: resolveBrowserOriginPolicy({ req: params.req, cfg }),
  });
  const admissionPolicy = structuredClone(readAdmissionPolicy(params.cfg));
  const assertCurrent = () => {
    if (
      (params.authResult.delegation &&
        !isGatewayDelegationCurrent(
          params.authResult.delegation,
          params.getRuntimeConfig?.() ?? getRuntimeConfig(),
        )) ||
      params.req.aborted ||
      params.req.socket?.destroyed ||
      params.res?.destroyed ||
      params.res?.writableEnded ||
      !isDeepStrictEqual(
        admissionPolicy,
        readAdmissionPolicy(params.getRuntimeConfig?.() ?? getRuntimeConfig()),
      )
    ) {
      throw new Error("HTTP profile acquisition authority expired");
    }
  };
  assertCurrent();
  const options = { assertCurrent };
  if (params.authResult.deviceTokenPerson) {
    const person = params.authResult.deviceTokenPerson;
    const profile = await prepareHttpProfile(person.profileId, 0, assertCurrent, params.cfg);
    if (profile.authenticatedUserProfile.profileId !== person.profileId) {
      throw new Error("Personal device credential identity changed");
    }
    return {
      ...profile,
      personProfileId: profile.authenticatedUserProfile.profileId,
    };
  }
  const authenticatedUserId = normalizeOptionalString(params.authResult.user);
  const rolesConfigured = isNamedOperatorRoleEnforcementEnabled(params.cfg);
  const aurotroneIdPrincipal =
    params.authResult.method === "trusted-proxy" ? params.authResult.aurotroneId : undefined;
  const accessPoliciesConfigured = hasGatewayOperatorAccessPolicies(params.cfg, {
    aurotroneIdPrincipal,
  });
  if (!authenticatedUserId) {
    const aurotroneIdOwner = aurotroneIdPrincipal?.kind === "owner";
    if (
      shouldUseGatewayOwnerProfile({
        role: "operator",
        authenticatedUserId,
        authMethod: params.authResult.method,
        rolesConfigured,
        aurotroneIdOwner,
      })
    ) {
      if (aurotroneIdOwner) {
        try {
          const linked = await resolveAurotroneIdOwnerProfile();
          assertCurrent();
          if (linked) {
            return await prepareHttpProfile(linked.profileId, linked.updatedAt, assertCurrent);
          }
        } catch (error) {
          assertCurrent();
          profileLog.warn(`linked owner profile resolution failed: ${formatForLog(error)}`);
        }
      }
      try {
        const displayName = await resolveHostAccountName();
        assertCurrent();
        const profile = await ensureCanonicalGatewayOwnerProfile(displayName, options);
        return await prepareHttpProfile(profile.id, profile.updatedAt, assertCurrent);
      } catch (error) {
        assertCurrent();
        profileLog.warn(`owner profile resolution failed: ${formatForLog(error)}`);
        return {};
      }
    }
    throw new Error("operator role policies require a verified durable user profile");
  }
  try {
    const syncGitHubIdentity = createAuthenticatedGitHubIdentitySync({
      authResult: params.authResult,
      authConfig: params.cfg.gateway?.auth,
      config: params.cfg,
      requestHeaders: params.req.headers,
      assertCurrent,
    });
    const member =
      params.authResult.method === "trusted-proxy" &&
      params.authResult.aurotroneId?.kind === "member"
        ? params.authResult.aurotroneId
        : undefined;
    const delegation = params.authResult.delegation;
    const profile = delegation
      ? await ensureCanonicalDelegatedUserProfile(
          { ...delegation.identity, defaultDisplayName: delegation.accountProfile?.name },
          options,
        )
      : member
        ? await ensureCanonicalUserProfileForAurotroneIdIdentity(
            { accountId: member.accountId },
            options,
          )
        : syncGitHubIdentity
          ? await syncGitHubIdentity()
          : params.authResult.tailscaleIdentity
            ? await ensureCanonicalUserProfileForTailscaleIdentity(
                params.authResult.tailscaleIdentity,
                options,
              )
            : await ensureCanonicalUserProfileForEmail(authenticatedUserId, options);
    const profileId = "profileId" in profile ? profile.profileId : profile.id;
    await syncTrustedProxyGitCoauthor({
      authConfig: params.cfg.gateway?.auth,
      authResult: params.authResult,
      headers: params.req.headers,
      profileId,
      assertCurrent,
    });
    const profileResult = await prepareHttpProfile(
      profileId,
      profile.updatedAt,
      assertCurrent,
      usesSharedSecretGatewayMethod(params.authResult.method) ? undefined : params.cfg,
      aurotroneIdPrincipal,
    );
    const prepared: AuthenticatedHttpUserProfile = {
      ...profileResult,
      ...(usesSharedSecretGatewayMethod(params.authResult.method)
        ? {}
        : { personProfileId: profileResult.authenticatedUserProfile.profileId }),
    };
    if (delegation) {
      const profileCurrent = prepared.hasCurrentProfileAuthority;
      return {
        ...prepared,
        hasCurrentProfileAuthority: () =>
          profileCurrent?.() !== false &&
          isGatewayDelegationCurrent(delegation, params.getRuntimeConfig?.() ?? getRuntimeConfig()),
      };
    }
    return prepared;
  } catch (error) {
    assertCurrent();
    if (
      params.authResult.delegation ||
      aurotroneIdPrincipal?.kind === "member" ||
      rolesConfigured ||
      Boolean(params.cfg.gateway?.aurotroneId?.enabled) ||
      accessPoliciesConfigured
    ) {
      throw error;
    }
    return {};
  }
}

async function prepareHttpProfile(
  profileId: string,
  updatedAt: number,
  assertCurrent: () => void,
  cfg?: AurotroneConfig,
  aurotroneIdPrincipal?: AurotroneIdTunnelPrincipal,
) {
  assertCurrent();
  if (cfg && hasGatewayOperatorAccessPolicies(cfg, { aurotroneIdPrincipal })) {
    (await prepareUserProfileCatalog()).release();
    assertCurrent();
  }
  const authority = await prepareUserProfileRoleAuthority(profileId);
  assertCurrent();
  if (!authority?.isCurrent()) {
    throw new Error("HTTP profile changed during acquisition. Retry the request.");
  }
  const display = authority.display;
  const member = operatorRoleSubject(authority).aurotroneIdMember;
  const hasCurrentProfileAuthority = () =>
    authority.isCurrent() && member === operatorRoleSubject(authority).aurotroneIdMember;
  const operatorRolePolicy = cfg
    ? aurotroneIdSubjectRolePolicy(aurotroneIdPrincipal, () =>
        resolveOperatorRolePolicyForAssignment(
          display.id,
          authority.role,
          cfg,
          authority.githubLogin ?? null,
          operatorRoleSubject(authority),
        ),
      )
    : undefined;
  const operatorAccessAuthority = cfg
    ? resolveGatewayOperatorAccessAuthority(profileId, cfg, { aurotroneIdPrincipal })
    : undefined;
  assertCurrent();
  if (!authority.isCurrent()) {
    throw new Error("HTTP profile changed during acquisition. Retry the request.");
  }
  return {
    ...projectHttpProfile(display, updatedAt, operatorRolePolicy, operatorAccessAuthority),
    ...(cfg ? { hasCurrentProfileAuthority } : {}),
    ...(cfg
      ? {
          preparedSessionProfile: {
            profileId: authority.profileId,
            aliases: new Set(authority.aliases),
            role: authority.role,
            githubLogin: authority.githubLogin,
            aurotroneIdAccountIds: authority.aurotroneIdAccountIds,
          },
        }
      : {}),
  };
}

export function resolveHttpProfile(
  profileId: string,
  cfg?: AurotroneConfig,
  aurotroneIdPrincipal?: AurotroneIdTunnelPrincipal,
) {
  const profile = captureResidentUserProfileAccess(profileId).assertCurrent();
  const display = projectUserProfileDisplay(profile);
  const operatorRolePolicy = cfg
    ? aurotroneIdSubjectRolePolicy(aurotroneIdPrincipal, () =>
        resolveOperatorRolePolicyForAssignment(
          profile.id,
          profile.role ?? null,
          cfg,
          profile.githubLogin ?? null,
          operatorRoleSubject(profile),
        ),
      )
    : undefined;
  const operatorAccessAuthority =
    cfg && aurotroneIdPrincipal?.kind !== "owner"
      ? resolveGatewayOperatorAccessAuthority(profileId, cfg, { aurotroneIdPrincipal })
      : undefined;
  return projectHttpProfile(
    display,
    profile.updated_at,
    operatorRolePolicy,
    operatorAccessAuthority,
  );
}

function projectHttpProfile(
  display: ReturnType<typeof projectUserProfileDisplay>,
  updatedAt: number,
  operatorRolePolicy: GatewayOperatorRoleDefinition | undefined,
  operatorAccessAuthority: GatewayOperatorAccessAuthority | null | undefined,
) {
  return {
    authenticatedUserProfile: {
      profileId: display.id,
      displayName: display.displayName,
      avatarRevision: display.avatarRevision,
      hasAvatar: display.hasAvatar,
      updatedAt,
    },
    ...(operatorRolePolicy ? { operatorRolePolicy } : {}),
    ...(operatorAccessAuthority !== undefined ? { operatorAccessAuthority } : {}),
  };
}

export function applyHttpOperatorRoleScopeCeiling(
  scopes: string[],
  auth: Pick<AuthenticatedHttpUserProfile, "operatorRolePolicy"> | undefined,
): string[] {
  const allowedScopes = auth?.operatorRolePolicy?.scopes;
  return allowedScopes ? intersectOperatorScopes(scopes, allowedScopes) : scopes;
}
