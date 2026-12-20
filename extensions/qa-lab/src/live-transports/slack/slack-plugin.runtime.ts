import { loadQaRunnerBundledPluginTestApi } from "aurotrone/plugin-sdk/qa-runner-runtime";

type SlackQaRuntime = typeof import("@aurotrone/slack/test-api.js");

let cachedSlackQaRuntime: SlackQaRuntime | undefined;

export function loadSlackQaRuntime(): SlackQaRuntime {
  cachedSlackQaRuntime ??= loadQaRunnerBundledPluginTestApi<SlackQaRuntime>("slack");
  return cachedSlackQaRuntime;
}
