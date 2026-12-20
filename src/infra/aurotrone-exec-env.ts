import type { SystemRunExecutionContext } from "../../packages/gateway-protocol/src/system-run-execution-context.js";

export const AUROTRONE_CLI_ENV_VAR = "AUROTRONE_CLI";

export const SUBAGENT_EXEC_ENV_VAR = "AUROTRONE_SUBAGENT_EXEC";

const CLI_ENV_VALUE = "1";

export function markAurotroneExecEnv<T extends Record<string, string | undefined>>(env: T): T {
  return {
    ...env,
    [AUROTRONE_CLI_ENV_VAR]: CLI_ENV_VALUE,
  };
}

export function ensureAurotroneExecMarkerOnProcess(
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  env[AUROTRONE_CLI_ENV_VAR] = CLI_ENV_VALUE;
  return env;
}

export function buildExecRoutingEnv(
  context?: SystemRunExecutionContext,
): Record<string, string> | undefined {
  const { senderId, chatId, subagent } = context ?? {};
  if (!senderId && !chatId && !subagent) {
    return undefined;
  }
  return {
    ...(senderId || chatId
      ? {
          AUROTRONE_CHANNEL_CONTEXT: JSON.stringify({
            ...(senderId ? { sender: { id: senderId } } : {}),
            ...(chatId ? { chat: { id: chatId } } : {}),
          }),
        }
      : {}),
    ...(subagent ? { [SUBAGENT_EXEC_ENV_VAR]: "1" } : {}),
  };
}
