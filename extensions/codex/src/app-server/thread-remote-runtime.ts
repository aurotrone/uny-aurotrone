import { AUROTRONE_VERSION } from "aurotrone/plugin-sdk/agent-harness-registration";
import { asOptionalRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import { safeParseJson } from "aurotrone/plugin-sdk/text-utility-runtime";
import { parse as parseSemver } from "semver";
import { buildCodexAppServerRuntimeFingerprint } from "./plugin-app-cache-key.js";
import type { CodexAppServerThreadBinding } from "./session-binding.js";
import type { CodexStartOrResumeThreadParams } from "./thread-lifecycle-types.js";

export function matchCodexRemoteResumeRuntimeFingerprint(
  params: CodexStartOrResumeThreadParams,
  binding: CodexAppServerThreadBinding,
): string | undefined {
  const { appServer, appServerRuntimeFingerprint: current, client } = params;
  const saved = binding.appServerRuntimeFingerprint;
  const { start } = appServer;
  if (
    !saved ||
    !current ||
    current === saved ||
    binding.connectionScope !== undefined ||
    binding.nativeToolPolicyRestricted ||
    binding.restrictedThreadConfigFingerprint ||
    binding.ringZeroConfigFingerprint !== undefined ||
    params.nativeCodeModeEnabled === false ||
    appServer.connectionClass !== "remote" ||
    start.transport !== "websocket" ||
    !start.url ||
    URL.parse(start.url)?.protocol !== "wss:"
  ) {
    return undefined;
  }

  const runtimeIdentity = client.getRuntimeIdentity();
  if (
    !runtimeIdentity?.serverVersion ||
    !runtimeIdentity.userAgent ||
    !runtimeIdentity.codexHome ||
    !runtimeIdentity.platformFamily ||
    !runtimeIdentity.platformOs ||
    current !== buildCodexAppServerRuntimeFingerprint({ appServer, runtimeIdentity })
  ) {
    return undefined;
  }

  const echoStart = " (aurotrone; ";
  const liveEcho = `${echoStart}${AUROTRONE_VERSION})`;
  const userAgentPrefix = runtimeIdentity.userAgent.slice(0, -liveEcho.length);
  if (
    !runtimeIdentity.userAgent.endsWith(liveEcho) ||
    !parseSemver(AUROTRONE_VERSION) ||
    !userAgentPrefix ||
    userAgentPrefix.includes(echoStart)
  ) {
    return undefined;
  }

  const savedFingerprint = asOptionalRecord(safeParseJson<unknown>(saved));
  const savedUserAgent = asOptionalRecord(savedFingerprint?.runtimeIdentity)?.userAgent;
  const savedVersion =
    typeof savedUserAgent === "string"
      ? savedUserAgent.match(/ \(aurotrone; ([0-9][0-9A-Za-z.+-]*)\)$/u)?.[1]
      : undefined;
  if (!savedVersion || !parseSemver(savedVersion)) {
    return undefined;
  }

  const expectedSaved = buildCodexAppServerRuntimeFingerprint({
    appServer,
    runtimeIdentity: {
      ...runtimeIdentity,
      userAgent: `${userAgentPrefix}${echoStart}${savedVersion})`,
    },
  });
  return expectedSaved === saved ? saved : undefined;
}
