import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { cleanupTempDirs, makeTempDir } from "../../test/helpers/temp-dir.js";
import { redactSupportString } from "../logging/diagnostic-support-redaction.js";
import { AUROTRONE_AGENT_SCHEMA_VERSION } from "../state/aurotrone-agent-db-contract.js";
import { AUROTRONE_STATE_SCHEMA_VERSION } from "../state/aurotrone-state-db-contract.js";
import {
  formatEarlyGitReleaseRefusal,
  inspectEarlyGitReleaseSchemaChange as inspect,
  type EarlyGitReleaseRecoveryStart,
} from "./update-candidate-check-early-release.js";

const roots: string[] = [];
afterEach(() => cleanupTempDirs(roots));

const refuse = (
  root: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = "linux",
  recovery: EarlyGitReleaseRecoveryStart = { started: false },
) => {
  const change = inspect(root, env);
  return change ? formatEarlyGitReleaseRefusal(change, recovery, env, platform) : null;
};

const rebuild = (link: string) => {
  const quoted = `"${link}/git-install/lib/node_modules/aurotrone"`;
  return `oc_link= && git pull --ff-only && aurotrone gateway stop --force && pnpm install --frozen-lockfile && pnpm build && oc_link=$(readlink ${quoted} || true) && rm -f ${quoted} && aurotrone gateway install --force || { [ -z "$oc_link" ] || [ -L ${quoted} ] || ln -s "$oc_link" ${quoted}; aurotrone gateway start; false; }`;
};

function sqlite(file: string, version: number, setup = "") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; ${setup} PRAGMA user_version = ${version};`);
  db.close();
}

function install(params: {
  state?: number;
  agents?: number[];
  layout?: "build" | "current" | "package";
  legacyLink?: boolean;
  registered?: boolean;
}) {
  const stateDir = makeTempDir(roots, "aurotrone-early-release-");
  const prefix = path.join(stateDir, "git-install");
  const agents = (params.agents ?? [AUROTRONE_AGENT_SCHEMA_VERSION - 1]).map((version, index) => {
    const file = path.join(
      stateDir,
      params.registered === true ? "registered-agents" : "agents",
      `a${index}`,
      "agent",
      "aurotrone-agent.sqlite",
    );
    sqlite(file, version);
    return file;
  });
  sqlite(
    path.join(stateDir, "state", "aurotrone.sqlite"),
    params.state ?? AUROTRONE_STATE_SCHEMA_VERSION - 1,
    `CREATE TABLE agent_databases (path TEXT, agent_id TEXT);
     ${(params.registered === false ? [] : agents).map((file, index) => `INSERT INTO agent_databases VALUES ('${file}', 'a${index}');`).join("\n")}`,
  );
  const root = path.join(
    prefix,
    "releases",
    "git-b",
    ...{ build: ["build"], current: ["aurotrone"], package: ["lib", "node_modules", "aurotrone"] }[
      params.layout ?? "build"
    ],
  );
  fs.mkdirSync(root, { recursive: true });
  if (params.legacyLink !== false) {
    fs.mkdirSync(path.join(prefix, "releases", "git-a", "lib", "node_modules", "aurotrone"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(prefix, "lib", "node_modules"), { recursive: true });
    fs.symlinkSync(
      "../../releases/git-a/lib/node_modules/aurotrone",
      path.join(prefix, "lib", "node_modules", "aurotrone"),
    );
  }
  return { root, stateDir, env: { AUROTRONE_STATE_DIR: stateDir } as NodeJS.ProcessEnv };
}

it("refuses a schema change for the early release updater and names the rebuild for the platform", () => {
  const { root, stateDir, env } = install({});
  const home = path.dirname(stateDir);
  const homeEnv = { ...env, HOME: home };
  for (const platform of ["darwin", "linux"] as const) {
    const lines = refuse(root, homeEnv, platform)!.split("\n");
    expect(lines[0]).toContain(
      `state schema ${AUROTRONE_STATE_SCHEMA_VERSION - 1} to ${AUROTRONE_STATE_SCHEMA_VERSION}, agent schema ${AUROTRONE_AGENT_SCHEMA_VERSION - 1} to ${AUROTRONE_AGENT_SCHEMA_VERSION}`,
    );
    expect(lines).toContain(
      "The update stopped before switching releases; the Gateway was not touched. Running `aurotrone update` again stops here the same way.",
    );
    expect(lines.at(-1)).toBe(rebuild(`$HOME/${path.basename(stateDir)}`));
    expect(lines.join("\n")).not.toContain(home);
    expect(lines.join("\n")).not.toMatch(/automatic|background|systemctl|launchctl/iu);
  }
  const windows = refuse(root, homeEnv, "win32")!.split("\n");
  expect(windows.slice(-4)).toEqual([
    "git pull --ff-only",
    "aurotrone gateway stop --force",
    "pnpm install --frozen-lockfile",
    "pnpm build",
  ]);
  expect(windows.at(-5)).toContain(
    "then remove the link git-install\\lib\\node_modules\\aurotrone in the Aurotrone state directory and run `aurotrone gateway install --force`",
  );
  expect(refuse(root, homeEnv, "darwin")).toBe(refuse(root, homeEnv, "darwin"));
});

it.runIf(process.platform !== "win32")(
  "names a link path the shell resolves to this state directory's link",
  () => {
    const { root, stateDir } = install({});
    const home = makeTempDir(roots, "aurotrone-early-release-home-");
    const odd = path.join(home, 'state "$x" `y` \\z');
    fs.renameSync(stateDir, odd);
    const line = refuse(
      root.replace(stateDir, odd),
      { AUROTRONE_STATE_DIR: odd, HOME: home },
      "linux",
    )!
      .split("\n")
      .at(-1)!;
    const word = /rm -f ("(?:[^"\\]|\\.)*")/u.exec(line)![1];
    const expanded = execFileSync("/bin/sh", ["-c", `printf %s ${word}`], {
      env: { HOME: home, PATH: process.env.PATH },
      encoding: "utf8",
    });
    expect(expanded).toBe(path.join(odd, "git-install", "lib", "node_modules", "aurotrone"));
    expect(fs.lstatSync(expanded).isSymbolicLink()).toBe(true);
  },
);

it.runIf(process.platform !== "win32")(
  "runs the printed line only with a known state directory and restores the link when the install fails",
  () => {
    const { root, stateDir, env } = install({});
    const line = refuse(root, { ...env, HOME: "/nonexistent-home" }, "linux")!
      .split("\n")
      .at(-1)!;
    const bin = makeTempDir(roots, "aurotrone-early-release-bin-");
    const log = path.join(bin, "calls.log");
    for (const tool of ["git", "pnpm", "aurotrone"]) {
      fs.writeFileSync(
        path.join(bin, tool),
        `#!/bin/sh\necho "${tool} $*" >> "${log}"\n[ "$1 $2" = "gateway install" ] && [ -n "$FAIL_INSTALL" ] && exit 1\nexit 0\n`,
        { mode: 0o755 },
      );
    }
    const run = (extra: NodeJS.ProcessEnv) =>
      spawnSync("/bin/sh", ["-c", line], {
        env: { PATH: `${bin}:/usr/bin:/bin`, ...extra },
        encoding: "utf8",
      });
    const link = path.join(stateDir, "git-install", "lib", "node_modules", "aurotrone");

    const unset = run({});
    expect(unset.status).not.toBe(0);
    expect(unset.stderr).toContain("set it to the Aurotrone state directory");
    expect(fs.existsSync(log)).toBe(false);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);

    const target = fs.readlinkSync(link);
    const failed = run({ AUROTRONE_STATE_DIR: stateDir, FAIL_INSTALL: "1" });
    expect(failed.status).not.toBe(0);
    expect(fs.readlinkSync(link)).toBe(target);
    expect(fs.readFileSync(log, "utf8").trim().split("\n").slice(-2)).toEqual([
      "aurotrone gateway install --force",
      "aurotrone gateway start",
    ]);
    fs.rmSync(log);

    expect(run({ AUROTRONE_STATE_DIR: stateDir }).status).toBe(0);
    expect(fs.readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "git pull --ff-only",
      "aurotrone gateway stop --force",
      "pnpm install --frozen-lockfile",
      "pnpm build",
      "aurotrone gateway install --force",
    ]);
    expect(fs.lstatSync(link, { throwIfNoEntry: false })).toBeUndefined();
  },
);

it("survives the early updater's redaction of its check output unchanged", () => {
  const { root, stateDir, env } = install({});
  const job = { status: "launchctl print gui/501/ai.aurotrone.update-recovery", log: "tail -f x" };
  for (const home of [path.dirname(stateDir), "/nonexistent-home"]) {
    for (const recovery of [
      { started: false, reason: "no desktop login session" },
      { started: true, job, target: "a".repeat(40) },
    ] as const) {
      const refusal = refuse(root, { ...env, HOME: home }, "darwin", recovery)!;
      expect(
        redactSupportString(refusal, { env: { HOME: home }, stateDir }, { maxLength: 8192 }),
      ).toBe(refusal);
    }
  }
});

it("says the release finishes the update when the recovery started, and names no rebuild", () => {
  const { root, env } = install({});
  const job = { status: "systemctl --user status u", log: "journalctl --user -u u" };
  const started = refuse(root, env, "linux", { started: true, job, target: "b".repeat(40) })!;
  expect(started).toContain("the new release finishes the update in the background");
  expect(started).toContain(`moves the checkout to ${"b".repeat(11)}`);
  expect(started.split("\n").at(-1)).toBe(
    "Follow progress: systemctl --user status u (log: journalctl --user -u u)",
  );
  expect(started).not.toContain("git pull");
  const running = refuse(root, env, "linux", { started: false, running: job })!;
  expect(running).toContain("That recovery is still running and finishes the update");
  expect(running).not.toContain("git pull");
  const lines = refuse(root, env, "linux", {
    started: false,
    reason: "pnpm is not on PATH",
  })!.split("\n");
  expect(lines.at(-3)).toBe("Automatic recovery did not start: pnpm is not on PATH.");
  expect(lines.at(-1)).toContain("git pull --ff-only");
});

it("keeps stopping an early updater while an earlier recovery's release exists", () => {
  const { root, env, stateDir } = install({
    state: AUROTRONE_STATE_SCHEMA_VERSION,
    agents: [AUROTRONE_AGENT_SCHEMA_VERSION],
  });
  expect(inspect(root, env)).toBeNull();
  fs.mkdirSync(path.join(stateDir, "git-install", "recovery", "aurotrone"), { recursive: true });
  expect(inspect(root, env)).toMatchObject({ root, pending: null });
  expect(refuse(root, env)).toContain("An automatic recovery that an earlier update started");
});

it("refuses when one agent store is older, registered or not", () => {
  for (const registered of [true, false]) {
    const { root, env } = install({
      state: AUROTRONE_STATE_SCHEMA_VERSION,
      agents: [AUROTRONE_AGENT_SCHEMA_VERSION, AUROTRONE_AGENT_SCHEMA_VERSION - 1],
      registered,
    });
    expect(refuse(root, env)).toContain(
      `migrates your databases (agent schema ${AUROTRONE_AGENT_SCHEMA_VERSION - 1} to ${AUROTRONE_AGENT_SCHEMA_VERSION}).`,
    );
  }
});

it("finds the early release layout through a linked state directory", () => {
  const { root, stateDir } = install({});
  const alias = path.join(makeTempDir(roots, "aurotrone-early-release-alias-"), "state");
  fs.symlinkSync(stateDir, alias);
  expect(refuse(root, { AUROTRONE_STATE_DIR: alias })).not.toBeNull();
});

it("lets the early release updater through when nothing migrates or state is unreadable", () => {
  for (const agents of [[AUROTRONE_AGENT_SCHEMA_VERSION], []]) {
    const { root, env } = install({ state: AUROTRONE_STATE_SCHEMA_VERSION, agents });
    expect(refuse(root, env)).toBeNull();
  }
  const newer = install({ state: AUROTRONE_STATE_SCHEMA_VERSION + 1, agents: [] });
  expect(refuse(newer.root, newer.env)).toBeNull();
  const postgres = install({ state: 0, agents: [] });
  expect(refuse(postgres.root, postgres.env)).toBeNull();
  const unreadable = install({});
  fs.writeFileSync(path.join(unreadable.stateDir, "state", "aurotrone.sqlite"), "not a database");
  expect(refuse(unreadable.root, unreadable.env)).toBeNull();
});

it("reads a rollback-journal store with locks, so a writer's commit is not skipped", async () => {
  const { root, env, stateDir } = install({ state: AUROTRONE_STATE_SCHEMA_VERSION });
  const file = path.join(stateDir, "agents", "a0", "agent", "aurotrone-agent.sqlite");
  const sql = `PRAGMA journal_mode = DELETE; BEGIN EXCLUSIVE; PRAGMA user_version = ${AUROTRONE_AGENT_SCHEMA_VERSION};`;
  const code = `const db = new (require("node:sqlite").DatabaseSync)(process.argv[1]); db.exec(process.argv[2]); console.log(); setTimeout(() => db.exec("COMMIT"), 300);`;
  const writer = spawn(process.execPath, ["-e", code, file, sql]);
  const exited = once(writer, "exit");
  try {
    await Promise.race([once(writer.stdout, "data"), exited]);
    expect(refuse(root, env)).toBeNull();
  } finally {
    await exited;
  }
});

it("never refuses another updater, which can finish a schema change", () => {
  for (const shape of [
    { layout: "current" as const },
    { layout: "package" as const },
    { legacyLink: false },
  ]) {
    const { root, env } = install(shape);
    expect(refuse(root, env)).toBeNull();
  }
  const { env } = install({});
  const elsewhere = path.join(makeTempDir(roots, "aurotrone-early-other-"), "releases/x/build");
  fs.mkdirSync(elsewhere, { recursive: true });
  expect(refuse(elsewhere, env)).toBeNull();
});
