import { getRuntimeConfigSnapshot } from "../../config/runtime-snapshot.js";
import type { GatewayOperatorRoleDefinition } from "../../config/types.gateway.js";
import type { AurotroneConfig } from "../../config/types.js";
import { isAurotroneIdEnabled } from "../../shared/aurotrone-id-policy.js";
import {
  ADMIN_SCOPE,
  APPROVALS_SCOPE,
  QUESTIONS_SCOPE,
  READ_SCOPE,
  SESSION_READ_SCOPE,
  SESSION_WRITE_SCOPE,
  TALK_SCOPE,
  WRITE_SCOPE,
} from "../operator-scopes.js";
import type { AurotroneIdStatus } from "./service-status.js";

const MEMBER_ROLE_PRESETS: Record<
  "admin" | "operator" | "viewer" | "guest",
  GatewayOperatorRoleDefinition
> = {
  admin: {
    sessions: { others: "write" },
    agents: "*",
    scopes: [ADMIN_SCOPE],
  },
  operator: {
    sessions: { others: "write" },
    agents: "*",
    scopes: [READ_SCOPE, WRITE_SCOPE, APPROVALS_SCOPE, QUESTIONS_SCOPE, TALK_SCOPE],
  },
  guest: {
    sessions: { others: "invited", maxInvitedAccess: "send" },
    agents: "*",
    scopes: [SESSION_READ_SCOPE, SESSION_WRITE_SCOPE],
    sandbox: "required",
  },
  viewer: {
    sessions: { others: "view" },
    agents: "*",
    scopes: [SESSION_READ_SCOPE],
  },
};

function missingMemberRolePresets(config: AurotroneConfig) {
  return Object.entries(MEMBER_ROLE_PRESETS).filter(
    ([name]) => !Object.hasOwn(config.gateway?.roles?.definitions ?? {}, name),
  );
}

export function listMissingMemberRolePresets(config: AurotroneConfig): string[] {
  return missingMemberRolePresets(config).map(([name]) => name);
}

export function withMissingMemberRolePresets(config: AurotroneConfig): AurotroneConfig {
  if (!isAurotroneIdEnabled(config.gateway?.aurotroneId)) {
    return config;
  }
  const roles = config.gateway?.roles;
  const missing = missingMemberRolePresets(config);
  if (!missing.length) {
    return config;
  }
  return {
    ...config,
    gateway: {
      ...config.gateway,
      roles: {
        ...roles,
        definitions: { ...roles?.definitions, ...structuredClone(Object.fromEntries(missing)) },
      },
    },
  };
}

export function createMemberRolePresetActivation(log: { warn: (message: string) => void }) {
  let active = false;
  let failure: string | undefined;
  let activationRequiresRestart = false;
  return {
    observeConfigApplication(this: void, config: AurotroneConfig, runtimeApplied: boolean): void {
      const liveConfig = getRuntimeConfigSnapshot();
      const liveDefinitions = liveConfig?.gateway?.roles?.definitions;
      activationRequiresRestart =
        !runtimeApplied &&
        isAurotroneIdEnabled(config.gateway?.aurotroneId) &&
        (!isAurotroneIdEnabled(liveConfig?.gateway?.aurotroneId) ||
          Object.keys(MEMBER_ROLE_PRESETS).some(
            (name) =>
              Object.hasOwn(config.gateway?.roles?.definitions ?? {}, name) &&
              !Object.hasOwn(liveDefinitions ?? {}, name),
          ));
    },
    status(status: AurotroneIdStatus): AurotroneIdStatus {
      if (activationRequiresRestart) {
        return {
          state: "failed",
          reason:
            "Restart the Gateway to finish turning on Aurotrone ID member roles; the saved config has not been applied.",
        };
      }
      return failure && status.state !== "off" ? { state: "failed", reason: failure } : status;
    },
    async reconcile(enabled: boolean): Promise<boolean> {
      if (active === enabled) {
        return false;
      }
      active = enabled;
      failure = undefined;
      if (!enabled) {
        return false;
      }
      try {
        const { replaceConfigFile, withConfigMutationExclusive } =
          await import("../../config/mutate.js");
        return await withConfigMutationExclusive(async (config) => {
          const sourceConfig = withMissingMemberRolePresets(config);
          if (sourceConfig === config) {
            return false;
          }
          await replaceConfigFile({
            sourceConfig,
            afterWrite: { mode: "auto" },
          });
          return true;
        });
      } catch (error) {
        failure = `Could not save Aurotrone ID member role presets: ${String(error)}. Fix the config write failure, then restart the Gateway or turn Aurotrone ID off and on.`;
        log.warn(`aurotrone-id: ${failure}`);
        return false;
      }
    },
  };
}
