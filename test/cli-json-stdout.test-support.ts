import { spawnSync } from "node:child_process";
import path from "node:path";
import { resolveNodeCompilerArgs } from "../scripts/lib/vitest-node-args.mts";

export function runBuiltCli(
  tempHome: string,
  args: string[],
  envOverrides: NodeJS.ProcessEnv = {},
  options: { inheritEnvironment?: boolean; execArgv?: string[]; input?: string } = {},
) {
  const env: NodeJS.ProcessEnv = {
    ...(options.inheritEnvironment === false ? { PATH: process.env.PATH } : process.env),
    HOME: tempHome,
    USERPROFILE: tempHome,
    AUROTRONE_TEST_FAST: "1",
  };
  delete env.AUROTRONE_HOME;
  delete env.AUROTRONE_STATE_DIR;
  delete env.AUROTRONE_CONFIG_PATH;
  delete env.VITEST;
  Object.assign(env, envOverrides);

  const entry = path.resolve(process.cwd(), "aurotrone.mjs");
  const nodeArgs = process.versions.bun ? [] : resolveNodeCompilerArgs(env);
  return spawnSync(process.execPath, [...nodeArgs, ...(options.execArgv ?? []), entry, ...args], {
    cwd: process.cwd(),
    env,
    input: options.input,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    timeout: 60_000,
  });
}
