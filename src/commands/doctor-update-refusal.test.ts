import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { expectBytesEqual } from "../../test/helpers/file-snapshots.js";
import { createManagedHandoffTestBinding } from "../../test/helpers/managed-handoff-isolation.js";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { renderGatewayServiceStartHints } from "../cli/daemon-cli/shared.js";
import { formatCliFailureLines } from "../cli/failure-output.js";
import { quoteCliArg, quotePowerShellArg } from "../cli/quote-cli-arg.js";
import { maybeStopManagedServiceBeforeMutableUpdate } from "../cli/update-cli/update-command-service-maintenance.js";
import { mockSystemAccountHome } from "../daemon/service.test-helpers.js";
import { resolveAurotronePackageRoot } from "../infra/aurotrone-root.js";
import * as tmpRoot from "../infra/tmp-aurotrone-dir.js";
import { resolveManagedUpdateLeaseDatabasePath } from "../infra/update-managed-service-handoff-lease.js";
import { createUpdateRun, recordUpdateRunStep } from "../infra/update-run-ledger.js";
import { buildUpdateDoctorEnv } from "../infra/update-runner-doctor.js";
import { readConfiguredParsedLogTail } from "../logging/log-tail.js";
import { flushLogger, resetLogger, setLoggerOverride } from "../logging/logger.js";
import type { AurotroneDatabaseSchemaPreflight } from "../state/aurotrone-database-preflight.js";
import { closeAurotroneStateDatabaseForTest } from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { deleteTestEnvValue } from "../test-utils/env.js";
import {
  type AurotroneTestState,
  withAurotroneTestState,
} from "../test-utils/aurotrone-test-state.js";
import { mockProcessPlatform } from "../test-utils/vitest-spies.js";
import { VERSION } from "../version.js";
import { fixtureGit } from "./doctor-git.test-support.js";
import { beginDoctorMaintenance } from "./doctor-maintenance.js";
import { guardUpdateDoctorSchemaUpgrade } from "./doctor-update-schema-guard.js";
import { externalDoctorEnv, pendingSchema } from "./doctor-update.test-support.js";

vi.mock("../infra/aurotrone-root.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/aurotrone-root.js")>()),
  resolveAurotronePackageRoot: vi.fn(),
}));
vi.mock("../cli/update-cli/update-command-service-maintenance.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../cli/update-cli/update-command-service-maintenance.js")
  >()),
  maybeStopManagedServiceBeforeMutableUpdate: vi.fn(),
}));
vi.mock("./doctor-service-repair-policy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./doctor-service-repair-policy.js")>()),
  shouldManageGatewayService: async () => true,
}));
vi.mock("../infra/update-run-reader.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/update-run-reader.js")>()),
  createUpdateRunAdmissionReader: () => () => [],
}));

const activationReason =
  "The update parent must stop the managed Gateway before Doctor maintenance; Doctor left the service unchanged.";
const maintenanceSuffix =
  " Stop the Gateway service and other Aurotrone processes using this state, then run aurotrone doctor --fix from an independent shell.";
const runtime = { log: vi.fn(), error: vi.fn(), exit: vi.fn() };
const quote = process.platform === "win32" ? quotePowerShellArg : quoteCliArg;

const tempDirs = useAutoCleanupTempDirTracker(afterEach);
beforeEach(() => {
  const directory = fs.realpathSync(tempDirs.make("doctor-refusal-handoff-"));
  const binding = createManagedHandoffTestBinding(directory);
  vi.spyOn(tmpRoot, "resolvePreferredAurotroneTmpDir").mockReturnValue(directory);
  vi.stubEnv("NODE_OPTIONS", `${process.env.NODE_OPTIONS ?? ""} ${binding.nodeOption}`.trim());
  binding.assertPath(resolveManagedUpdateLeaseDatabasePath());
  vi.clearAllMocks();
  mockSystemAccountHome();
});
afterEach(async () => {
  await flushLogger();
  closeAurotroneStateDatabaseForTest();
  setLoggerOverride(null);
  resetLogger();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type History =
  | "detached"
  | "main-rebase"
  | "expired"
  | "missing"
  | "ambiguous"
  | "same-tree"
  | "earlier-rebase"
  | "stale"
  | "npm";

function createCheckout(root: string, history: History) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "aurotrone" }));
  if (history === "npm") {
    return { previous: "", candidate: "" };
  }
  const git = fixtureGit(root, (args) =>
    history === "stale" && args[0] === "checkout"
      ? { GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z" }
      : {},
  );
  git("init", "-b", "installed");
  fs.writeFileSync(path.join(root, "generation"), "previous");
  git("add", ".");
  git("commit", "-m", "Previous installed source");
  const previous = git("rev-parse", "HEAD");
  const makeCommit = (generation: string, parent: string) => {
    fs.writeFileSync(path.join(root, "generation"), generation);
    git("add", ".");
    return git("commit-tree", git("write-tree"), "-p", parent, "-m", generation);
  };
  const intermediate = makeCommit("intermediate", previous);
  const candidate = makeCommit(history === "same-tree" ? "previous" : "candidate", intermediate);
  git("read-tree", "--reset", "-u", previous);
  if (history === "main-rebase") {
    git("branch", "main", intermediate);
    git("checkout", "main");
    git("rebase", candidate);
  } else if (history === "earlier-rebase") {
    git("branch", "main", previous);
    git("checkout", "main");
    git("rebase", intermediate);
    git("rebase", candidate);
  } else if (history === "missing") {
    git("update-ref", "HEAD", candidate);
    git("read-tree", "--reset", "-u", candidate);
  } else {
    if (history === "ambiguous" || history === "expired") {
      git("checkout", "--detach", intermediate);
    }
    git("checkout", "--detach", candidate);
    if (history === "expired") {
      git("reflog", "delete", "HEAD@{1}");
    }
  }
  return { previous: history === "expired" ? intermediate : previous, candidate };
}

async function withFixture(
  history: History,
  run: (fixture: {
    state: AurotroneTestState;
    root: string;
    previous: string;
    candidate: string;
    schemas: AurotroneDatabaseSchemaPreflight;
  }) => Promise<void>,
  running = true,
) {
  await withAurotroneTestState(
    {
      scenario: "minimal",
      layout: "home",
      env: {
        ...buildUpdateDoctorEnv({ allowGatewayServiceRepair: true, allowGatewayActivation: false }),
        AUROTRONE_HOME: undefined,
        AUROTRONE_PROFILE: undefined,
        AUROTRONE_CONTAINER_HINT: undefined,
        AUROTRONE_SUPERVISOR_MODE: undefined,
        AUROTRONE_SERVICE_MARKER: undefined,
        AUROTRONE_SERVICE_KIND: undefined,
        AUROTRONE_LAUNCHD_LABEL: undefined,
        AUROTRONE_SYSTEMD_UNIT: undefined,
        AUROTRONE_UPDATE_RUN_ID: undefined,
        AUROTRONE_LOG_LEVEL: "warn",
        AUROTRONE_DEBUG: undefined,
      },
    },
    async (state) => {
      deleteTestEnvValue("AUROTRONE_HOME");
      const root = state.path("checkout");
      const commits = createCheckout(root, history);
      vi.mocked(resolveAurotronePackageRoot).mockResolvedValue(root);
      vi.mocked(maybeStopManagedServiceBeforeMutableUpdate).mockResolvedValue({
        stopped: false,
        inspected: true,
        runtimeInspected: true,
        running,
        offline: false,
        serviceUpdateVerdict: {
          kind: "owned",
          root,
          fingerprint: "fixture-service",
          refreshDefinition: false,
        },
      });
      const schemas = pendingSchema(state.path("agent.sqlite"), "agent", 1, 2, "main");
      createUpdateRun({
        runId: "3752a66b-275f-4fe0-b43b-1c9a7e6fe7ca",
        trigger: "cli",
        before: { version: "2026.9.2" },
      });
      closeAurotroneStateDatabaseForTest();
      await flushLogger();
      setLoggerOverride({
        level: "warn",
        consoleLevel: "silent",
        file: state.path("warnings.log"),
      });
      try {
        await run({ state, root, schemas, ...commits });
      } finally {
        await flushLogger();
        setLoggerOverride(null);
        resetLogger();
      }
    },
  );
}

async function refusalError(work: Promise<unknown>): Promise<Error> {
  const error = await work.then(
    () => assert.fail("Expected Doctor to refuse before repair"),
    (reason: unknown) => reason,
  );
  assert(error instanceof Error);
  return error;
}

function maintenanceRefusal(root: string) {
  return refusalError(
    beginDoctorMaintenance({
      root,
      options: { repair: true, nonInteractive: true },
      runtime,
    }),
  );
}

function schemaRefusal(schemas: AurotroneDatabaseSchemaPreflight) {
  return refusalError(guardUpdateDoctorSchemaUpgrade({ schemas, runtime }));
}

async function warnings(): Promise<string> {
  await flushLogger();
  const tail = await readConfiguredParsedLogTail();
  return tail.lines.map((line) => line.message).join("\n");
}

function expectRecovery(output: string, root: string, previous: string) {
  const quotedRoot = quote(root);
  for (const fact of [
    "The previous source is intact in Git.",
    `Previous source commit: ${previous}`,
    `git -C ${quotedRoot} checkout ${previous}`,
    "pnpm install",
    "pnpm build",
    "Once the upgrade succeeds, subsequent updates validate before activation.",
    ...renderGatewayServiceStartHints(),
  ]) {
    expect(output).toContain(fact);
  }
  expect(output).not.toContain("pnpm install --");
}

it.each([true, false])(
  "names macOS service recovery when the Gateway is not offline (running=%s)",
  async (running) => {
    await withFixture(
      "npm",
      async ({ root }) => {
        mockProcessPlatform("darwin");
        const error = await maintenanceRefusal(root);
        expect(error.message).toContain("aurotrone gateway stop");
        expect(error.message).toContain("aurotrone update repair");
        expect(error.message).toContain("If the stop command already returned successfully");
        expect(error.message).toContain("managed-service shutdown did not complete");
        expect(error.message).toContain(
          `launchctl bootout gui/${process.getuid?.() ?? 501}/ai.aurotrone.gateway`,
        );
        expect(maybeStopManagedServiceBeforeMutableUpdate).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ phase: "inspect" }),
        );
      },
      running,
    );
  },
);

it.each([
  ["main-rebase", "schema"],
  ["expired", "schema"],
  ["detached", "maintenance"],
] as const)("records %s recovery after %s refusal", async (history, kind) => {
  await withFixture(history, async ({ root, previous, state, schemas }) => {
    const databasePath = resolveAurotroneStateSqlitePath(state.env);
    const before = fs.readFileSync(databasePath);
    const error = await (kind === "schema" ? schemaRefusal(schemas) : maintenanceRefusal(root));
    const output =
      kind === "schema"
        ? formatCliFailureLines({
            title: "CLI failed",
            error,
            argv: ["node", "aurotrone", "doctor", "--non-interactive", "--fix"],
            env: process.env,
          }).join("\n")
        : error.message;
    const message = output.trimEnd().split("\n").slice(-10).join("\n");
    if (kind === "schema") {
      const reason =
        "[aurotrone] Reason: Doctor refused update-time schema repair driven by Aurotrone 2026.9.2:";
      expect(message).toContain(reason);
      expect(message.indexOf(reason)).toBeLessThan(
        message.indexOf("The previous source is intact in Git."),
      );
      expectBytesEqual(fs.readFileSync(databasePath), before, "schema refusal database");
    } else {
      expect(
        message.startsWith(`Doctor could not enter maintenance. Error: ${activationReason}`),
      ).toBe(true);
      expect(maybeStopManagedServiceBeforeMutableUpdate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ phase: "inspect" }),
      );
    }
    expectRecovery(message, root, previous);
    const logged = await warnings();
    expect(logged).toContain(
      kind === "schema" ? "Doctor refused update-time schema repair" : activationReason,
    );
    expectRecovery(logged, root, previous);
  });
});

it("retains npm schema recovery and omits direct Doctor recovery for an update child", async () => {
  await withFixture("npm", async ({ root, schemas, state }) => {
    const expectedSchema =
      "Doctor refused update-time schema repair driven by Aurotrone 2026.9.2: this updater reopens the ledger with old code after migration, and version publication could not be deferred safely.\n" +
      `agent database ${state.path("agent.sqlite")}: on-disk schema 1, this build's schema 2. ` +
      "The blocked schema change was not applied.\nLet the updater restore the previous package and exit. Then use an independent shell with the original service account, package prefix, profile, and state/config overrides.\n" +
      `Manual update: aurotrone gateway stop && npm install -g aurotrone@${VERSION} --allow-scripts=aurotrone && aurotrone doctor --fix && aurotrone gateway start.\n` +
      `Use the package manager that owns this install (pnpm: pnpm add -g --allow-build=aurotrone aurotrone@${VERSION}; Bun: bun add -g --trust aurotrone@${VERSION}). On npm 11.15 and earlier, omit --allow-scripts=aurotrone.`;
    expect((await schemaRefusal(schemas)).message).toBe(expectedSchema);
    const maintenanceError = await maintenanceRefusal(root);
    expect(maintenanceError.message).toContain(
      `Doctor could not enter maintenance. Error: ${activationReason}`,
    );
    expect(maintenanceError.message).not.toContain(maintenanceSuffix);
    expect(await warnings()).toBe("");
  });
});

it("keeps non-driver schema admission and maintenance refusal unchanged", async () => {
  await withFixture("detached", async ({ root, schemas }) => {
    deleteTestEnvValue("AUROTRONE_UPDATE_IN_PROGRESS");
    await expect(guardUpdateDoctorSchemaUpgrade({ schemas, runtime })).resolves.toBeUndefined();
    vi.mocked(maybeStopManagedServiceBeforeMutableUpdate).mockResolvedValue({
      stopped: false,
      inspected: false,
      runtimeInspected: false,
      running: false,
      blockMessage: "Synthetic service inspection unavailable.",
    });
    expect((await maintenanceRefusal(root)).message).toBe(
      `Doctor could not enter maintenance. Error: Synthetic service inspection unavailable.${maintenanceSuffix}`,
    );
    expect(await warnings()).toBe("");
  });
});

it.each(["missing", "ambiguous", "same-tree", "earlier-rebase", "stale"] as const)(
  "does not guess a previous commit with %s history",
  async (history) => {
    await withFixture(history, async ({ root, schemas }) => {
      const message = (await schemaRefusal(schemas)).message;
      for (const output of [message, await warnings()]) {
        expect(output).toContain("The previous commit could not be determined; inspect");
        expect(output).toContain(`git -C ${quote(root)} reflog`);
        expect(output).not.toContain("Previous source commit:");
        expect(output).not.toContain(" checkout ");
      }
    });
  },
);

it("preserves Git recovery instead of accepting its package-style early markers", async () => {
  await withFixture("detached", async ({ root, previous, schemas }) => {
    Object.assign(process.env, externalDoctorEnv());
    recordUpdateRunStep("3752a66b-275f-4fe0-b43b-1c9a7e6fe7ca", {
      step: "aurotrone doctor",
      status: "in_progress",
    });
    const error = await schemaRefusal(schemas);
    expect(error).toMatchObject({ code: "update-schema-bump-unfenced" });
    expectRecovery(error.message, root, previous);
  });
});
