import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = {
  env?: Record<string, string>;
  if?: string;
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, boolean | string>;
};

type Job = {
  environment?: string;
  if?: string;
  name?: string;
  outputs?: Record<string, string>;
  permissions?: Record<string, string>;
  steps?: Step[];
  "timeout-minutes"?: number;
};

type Workflow = {
  concurrency?: { group: string; "cancel-in-progress": boolean };
  jobs?: Record<string, Job>;
  on?: {
    workflow_dispatch?: {
      inputs?: Record<string, { required?: boolean }>;
    };
  };
};

const source = readFileSync(".github/workflows/plugin-aurohub-new.yml", "utf8");
const workflow = parse(source) as Workflow;
const jobs = workflow.jobs ?? {};
const materializerSource =
  readFileSync("scripts/materialize-aurohub-cli.sh", "utf8") +
  readFileSync("scripts/lib/materialize-pinned-cli.sh", "utf8");
const aurohubCliPackage = JSON.parse(
  readFileSync(".github/release/aurohub-cli/package.json", "utf8"),
) as { dependencies?: Record<string, string> };
const aurohubCliLockBytes = readFileSync(".github/release/aurohub-cli/package-lock.json");
const aurohubCliLock = JSON.parse(aurohubCliLockBytes.toString("utf8")) as {
  packages?: Record<string, { integrity?: string; version?: string }>;
};

function job(name: string): Job {
  const value = jobs[name];
  expect(value, `missing ${name}`).toBeDefined();
  return value ?? {};
}

function step(jobValue: Job, name: string): Step {
  const value = jobValue.steps?.find((entry) => entry.name === name);
  expect(value, `missing step ${name}`).toBeDefined();
  return value ?? {};
}

describe("Plugin AuroHub New workflow", () => {
  it("isolates validation runs while serializing publication of the same target", () => {
    expect(workflow.concurrency).toEqual({
      group:
        "plugin-aurohub-new-${{ inputs.dry_run && format('dry-run-{0}', github.run_id) || github.event_name == 'workflow_dispatch' && inputs.ref || github.sha }}",
      "cancel-in-progress": false,
    });
  });

  it("binds trusted-main workflow code to an exact release target SHA", () => {
    expect(workflow.on?.workflow_dispatch?.inputs?.ref?.required).toBe(true);
    for (const input of [
      "bootstrap_workflow_sha",
      "release_tag",
      "release_publish_run_id",
      "release_publish_run_attempt",
      "release_publish_branch",
      "pretag_validation",
    ]) {
      expect(workflow.on?.workflow_dispatch?.inputs?.[input]?.required, input).toBe(false);
    }
    const resolve = job("resolve_bootstrap_plan");
    const checkout = step(resolve, "Checkout");
    expect(checkout.with?.ref).toBe("${{ github.sha }}");
    const guard = step(resolve, "Require trusted workflow source").run ?? "";
    expect(guard).toContain('WORKFLOW_REF}" == "refs/heads/main"');
    expect(guard).toContain("refs/tags/release-publish/");
    expect(guard).toContain(
      "Plugin AuroHub New workflow SHA does not match the parent-approved trusted-main SHA.",
    );
    const target = step(resolve, "Resolve checked-out ref").run ?? "";
    expect(target).toContain('[[ "${TARGET_REF}" =~ ^[a-f0-9]{40}$ ]]');
    expect(target).toContain('git rev-parse "refs/tags/${RELEASE_TAG}^{commit}"');
    expect(target).toContain(
      "Plugin AuroHub bootstrap target ${TARGET_REF} does not match ${RELEASE_TAG} (${tag_sha}).",
    );
    expect(target).toContain('git fetch --depth=1 --no-tags origin "${TARGET_REF}"');
  });

  it("enforces trusted-main ancestry from a shallow workflow checkout", () => {
    const guard = step(job("resolve_bootstrap_plan"), "Require trusted workflow source").run ?? "";
    const fixture = mkdtempSync(path.join(tmpdir(), "plugin-aurohub-new-guard-"));
    const repo = path.join(fixture, "checkout");
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", fixture, ...args], {
          encoding: "utf8",
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@example.com",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@example.com",
          },
        }).trim();
      git("init", "-q");
      const tree = git("mktree");
      const approved = git("commit-tree", "--no-gpg-sign", tree, "-m", "approved");
      const head = git("commit-tree", "--no-gpg-sign", tree, "-p", approved, "-m", "recovery");
      git("symbolic-ref", "HEAD", "refs/heads/main");
      git("update-ref", "HEAD", head);
      git("clone", "--depth=1", "--no-tags", pathToFileURL(fixture).href, repo);
      expect(git("-C", repo, "rev-parse", "--is-shallow-repository")).toBe("true");
      expect(spawnSync("git", ["-C", repo, "cat-file", "-e", approved]).status).not.toBe(0);
      mkdirSync(path.join(repo, "scripts"));
      copyFileSync(
        "scripts/plugin-release-branch-admission.py",
        path.join(repo, "scripts/plugin-release-branch-admission.py"),
      );
      writeFileSync(
        path.join(fixture, "gh"),
        `#!/bin/bash
case "\${!#}" in
  "repos/test/bootstrap/compare/${approved}...${head}?per_page=1&page=2") echo ahead ;;
  "repos/test/bootstrap/compare/${"f".repeat(40)}...${head}?per_page=1&page=2") echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
  *) echo 'unexpected compare request' >&2; exit 2 ;;
esac
`,
        { mode: 0o700 },
      );
      const runStep = (script: string, env: Record<string, string>) =>
        spawnSync("bash", ["-c", script], {
          cwd: repo,
          encoding: "utf8",
          env: {
            ...process.env,
            CI_GIT_OWNER: path.resolve(".github/actions/git-owner/owner.py"),
            GITHUB_REPOSITORY: "test/bootstrap",
            GITHUB_WORKSPACE: repo,
            PATH: `${fixture}:${process.env.PATH}`,
            ...env,
          },
        });
      const run = (actor: string, approvedSha: string, workflowRef = "refs/heads/main") =>
        runStep(guard, {
          APPROVED_WORKFLOW_SHA: approvedSha,
          GITHUB_ACTOR: actor,
          PRETAG_VALIDATION: "false",
          WORKFLOW_REF: workflowRef,
          WORKFLOW_SHA: head,
        });

      const recovery = run("aurotrone", approved);
      expect(recovery.status, recovery.stderr).toBe(0);
      const parentDispatch = run("github-actions[bot]", head);
      expect(parentDispatch.status, parentDispatch.stderr).toBe(0);
      expect(run("github-actions[bot]", approved).stderr).toContain(
        "does not match the parent-approved trusted-main SHA",
      );
      expect(run("aurotrone", "f".repeat(40)).stderr).toContain(
        "requires trusted main to contain the parent-approved SHA",
      );
      expect(run("aurotrone", approved, "refs/heads/release/2026.9.6").stderr).toContain(
        "requires trusted main or the protected SHA-pinned release-publish tag",
      );
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("supports a secretless pre-tag validation mode without tag or parent approval", () => {
    const resolveRun = step(job("resolve_bootstrap_plan"), "Resolve checked-out ref").run ?? "";
    expect(resolveRun).toContain('[[ "${PRETAG_VALIDATION}" == "true" ]]');
    expect(resolveRun).toContain(
      "Plugin AuroHub pre-tag validation must not include a release tag or parent approval tuple.",
    );
    expect(resolveRun).toContain(
      "Plugin AuroHub pre-tag validation target must be reachable from main or release/*.",
    );
    expect(resolveRun).toContain("Plugin AuroHub pre-tag validation requires dry_run=true.");

    const approval = job("validate_release_publish_approval");
    expect(approval.if).toContain("inputs.pretag_validation != true");
    for (const jobName of ["validate_bootstrap_trusted_publisher_cli", "pack_bootstrap_plugins"]) {
      const validationJob = job(jobName);
      expect(validationJob.if).toContain("inputs.pretag_validation == true");
      expect(validationJob.environment).toBeUndefined();
      expect(JSON.stringify(validationJob)).not.toContain("secrets.");
      expect(JSON.stringify(validationJob)).not.toContain("--publish-packed");
    }
    const protectedValidation = job("validate_bootstrap_artifact");
    expect(protectedValidation.if).toContain("inputs.pretag_validation == true");
    expect(JSON.stringify(protectedValidation)).not.toContain("--publish-packed");
    expect(JSON.stringify(protectedValidation)).not.toContain("trusted-publisher set");

    const publish = job("publish_bootstrap_plugins");
    expect(publish.if).toContain("inputs.pretag_validation != true");
    expect(publish.if).toContain("inputs.dry_run != true");
  });

  it("requires an exact attested parent tuple for approved dry-run validation", () => {
    const approval = job("validate_release_publish_approval");
    expect(approval.if).not.toContain("inputs.dry_run != true");
    expect(approval.if).toContain("inputs.pretag_validation != true");
    expect(approval.permissions).toEqual({
      actions: "read",
      attestations: "read",
      contents: "read",
    });
    expect(step(approval, "Download parent AuroHub bootstrap approval").with).toMatchObject({
      name: "aurohub-bootstrap-approval-${{ inputs.release_publish_run_id }}-${{ inputs.release_publish_run_attempt }}",
      "run-id": "${{ inputs.release_publish_run_id }}",
    });
    const validation = step(approval, "Validate release publish approval run");
    expect(validation.env).toMatchObject({
      RELEASE_APPROVAL_KIND: "aurohub-bootstrap",
      CHILD_WORKFLOW_SHA: "${{ inputs.bootstrap_workflow_sha }}",
      RELEASE_PACKAGES: "${{ inputs.plugins }}",
      RELEASE_TAG: "${{ inputs.release_tag }}",
      RELEASE_TARGET_SHA: "${{ needs.resolve_bootstrap_plan.outputs.ref_revision }}",
    });
    expect(validation.run).toContain("gh attestation verify");
    expect(validation.run).toContain(
      "actions/runs/${RELEASE_PUBLISH_RUN_ID}/attempts/${EXPECTED_RUN_ATTEMPT}",
    );
    expect(validation.run).toContain("repository: .repository.full_name");
    const projection = validation.run?.match(/jq '(\{[\s\S]*?\})'/u)?.[1];
    expect(projection).toMatch(/\bpath\s*,/u);
    expect(validation.run).toContain(
      'EXPECTED_WORKFLOW_REF="refs/tags/${EXPECTED_WORKFLOW_BRANCH}"',
    );
    expect(validation.run).toContain('--source-ref "${EXPECTED_WORKFLOW_REF}"');
    expect(validation.run).toContain('--source-digest "${EXPECTED_WORKFLOW_SHA}"');
  });

  it("packs target code only in the secretless producer", () => {
    const pack = job("pack_bootstrap_plugins");
    expect(pack.name).toBe("Pack immutable AuroHub bootstrap artifacts");
    expect(pack.environment).toBeUndefined();
    expect(pack.permissions).toEqual({ actions: "read", contents: "read" });
    expect(step(pack, "Checkout").with).toMatchObject({
      ref: "${{ github.sha }}",
      "fetch-depth": 1,
    });
    expect(step(pack, "Setup Node environment").with).toMatchObject({
      "cache-mode": "off",
      "install-deps": "false",
    });
    expect(pack.steps?.map(({ name }) => name).join("\n")).toContain(
      "Setup Node environment\nInstall trusted plugin tooling dependencies\nCheckout target revision\nInstall target dependencies",
    );
    const serialized = JSON.stringify(pack);
    expect(serialized).not.toContain("secrets.");
    expect(pack.outputs).toMatchObject({
      artifact_digest: "${{ steps.upload.outputs.artifact-digest }}",
      artifact_id: "${{ steps.upload.outputs.artifact-id }}",
      artifact_name: "${{ steps.artifact.outputs.name }}",
      artifact_run_attempt: "${{ github.run_attempt }}",
      artifact_run_id: "${{ github.run_id }}",
      artifact_size: "${{ steps.upload_binding.outputs.size }}",
      aurohub_toolchain_sha256: "${{ steps.aurohub_cli.outputs.lock_sha256 }}",
    });
    expect(step(pack, "Upload immutable AuroHub bootstrap artifact").with).toMatchObject({
      archive: true,
      name: "${{ steps.artifact.outputs.name }}",
      path: "${{ runner.temp }}/aurohub-bootstrap-artifact",
    });
    const packRun = step(pack, "Pack immutable AuroHub bootstrap artifacts").run ?? "";
    expect(packRun).not.toContain('mode}" == "configure-only"');
    expect(packRun).toContain("bash .release-harness/scripts/plugin-aurohub-publish.sh --pack");
    expect(packRun).not.toContain("bash scripts/plugin-aurohub-publish.sh --pack");
    expect(packRun).not.toContain("check-plugin-npm-runtime-builds.mts");
    expect(packRun).toContain("--validate-packed");
    expect(packRun).toContain("--aurohub-toolchain-integrity");
    expect(packRun).toContain("--aurohub-toolchain-sha256");
    expect(packRun).toContain("--aurohub-toolchain-version");
  });

  it("always validates the immutable handoff without credentials, including dry runs", () => {
    const validate = job("validate_bootstrap_artifact");
    expect(validate.environment).toBe("aurohub-plugin-bootstrap");
    expect(validate.permissions).toEqual({ actions: "read", contents: "read" });
    expect(validate.if).not.toContain("inputs.dry_run != true");
    expect(JSON.stringify(validate)).not.toContain("secrets.");
    expect(validate["timeout-minutes"]).toBe(45);
    const binding =
      step(validate, "Download and verify immutable AuroHub bootstrap artifact").run ?? "";
    expect(binding).toContain("aurohub-bootstrap-artifact.mjs download");
    expect(binding).toContain('--artifact-size "${ARTIFACT_SIZE}"');
    expect(binding).toContain('--run-attempt "${ARTIFACT_RUN_ATTEMPT}"');
    expect(binding).toContain('--consumer-run-attempt "${GITHUB_RUN_ATTEMPT}"');
    expect(binding).toContain('--producer-job-name "Pack immutable AuroHub bootstrap artifacts"');
    expect(binding).toContain("--aurohub-toolchain-integrity");
    expect(binding).toContain("--aurohub-toolchain-sha256");
    expect(binding).toContain("--aurohub-toolchain-version");
    expect(step(validate, "Validate packed AuroHub package identities").run).toContain(
      "--validate-packed",
    );
    expect(step(validate, "Require configure-only registry bytes to match target").run).toContain(
      "--mode configure-only-preflight",
    );
    expect(step(validate, "Require configure-only registry bytes to match target").run).toContain(
      '--terminal-run-attempt "${GITHUB_RUN_ATTEMPT}"',
    );
    expect(step(validate, "Upload immutable bootstrap validation evidence").with?.name).toBe(
      "aurohub-bootstrap-validation-${{ github.run_id }}-${{ github.run_attempt }}",
    );
  });

  it("uses a fresh trusted-main credential job after immutable validation", () => {
    const publish = job("publish_bootstrap_plugins");
    expect(publish.environment).toBe("aurohub-plugin-bootstrap");
    expect(publish.permissions).toEqual({ actions: "read", contents: "read" });
    expect(publish.if).toContain("inputs.dry_run != true");
    expect(publish.if).toContain("inputs.pretag_validation != true");
    expect(publish.if).toContain("needs.validate_bootstrap_artifact.result == 'success'");
    expect(publish["timeout-minutes"]).toBe(120);

    const checkout = step(publish, "Checkout trusted workflow tooling");
    expect(checkout.with).toMatchObject({
      ref: "${{ github.sha }}",
      path: ".release-harness",
      "persist-credentials": false,
    });
    const uses = (publish.steps ?? []).flatMap((entry) => (entry.uses ? [entry.uses] : []));
    expect(uses).toEqual([
      "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
      "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1",
      "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
    ]);

    const binding =
      step(publish, "Download and verify immutable AuroHub bootstrap artifact").run ?? "";
    expect(binding).toContain("aurohub-bootstrap-artifact.mjs download");
    expect(binding).toContain('--artifact-size "${ARTIFACT_SIZE}"');
    expect(binding).toContain('--run-attempt "${ARTIFACT_RUN_ATTEMPT}"');
    expect(binding).toContain('--consumer-run-attempt "${GITHUB_RUN_ATTEMPT}"');
    expect(binding).toContain('--producer-job-name "Pack immutable AuroHub bootstrap artifacts"');
    expect(binding).toContain("--aurohub-toolchain-integrity");
    expect(binding).toContain("--aurohub-toolchain-sha256");
    expect(binding).toContain("--aurohub-toolchain-version");
    expect(binding).toContain('--workflow-head-branch "${WORKFLOW_HEAD_BRANCH}"');
    expect(binding).toContain('--workflow-ref "${WORKFLOW_REF}"');
  });

  it("rehashes and validates tgz identity before exposing the token", () => {
    const publish = job("publish_bootstrap_plugins");
    const names = (publish.steps ?? []).map((entry) => entry.name);
    expect(names.indexOf("Rehash immutable AuroHub bootstrap artifacts")).toBeLessThan(
      names.indexOf("Write AuroHub token config"),
    );
    expect(
      names.indexOf("Validate packed AuroHub package identities before credentials"),
    ).toBeLessThan(names.indexOf("Write AuroHub token config"));
    expect(names.indexOf("Materialize locked AuroHub CLI")).toBeLessThan(
      names.indexOf("Write AuroHub token config"),
    );
    expect(
      names.indexOf("Reconfirm configure-only registry bytes before credentials"),
    ).toBeLessThan(names.indexOf("Write AuroHub token config"));
    expect(names.indexOf("Reconfirm release tag before credentials")).toBeLessThan(
      names.indexOf("Write AuroHub token config"),
    );
    expect(step(publish, "Rehash immutable AuroHub bootstrap artifacts").run).toContain(
      ".release-harness/scripts/lib/aurohub-bootstrap-artifact.mjs verify",
    );
    expect(
      step(publish, "Validate packed AuroHub package identities before credentials").run,
    ).toContain("--validate-packed");
    expect(step(publish, "Publish exact AuroHub bootstrap artifacts").run).toContain(
      "--publish-packed",
    );
    expect(step(publish, "Publish exact AuroHub bootstrap artifacts").run).toContain(
      "verify_release_tag_target",
    );
    expect(step(publish, "Publish exact AuroHub bootstrap artifacts").run).toContain(
      "AUROTRONE_AUROHUB_RELEASE_GIT_DIR",
    );
    expect(step(publish, "Publish exact AuroHub bootstrap artifacts").run).toContain(
      "AUROTRONE_AUROHUB_RELEASE_TAG",
    );
    expect(step(publish, "Publish exact AuroHub bootstrap artifacts").run).toContain(
      "AUROTRONE_AUROHUB_TARGET_SHA",
    );
    expect(step(publish, "Publish exact AuroHub bootstrap artifacts").run).toContain(
      "AUROTRONE_AUROHUB_PACKAGE_FAMILY",
    );
  });

  it("uses one lockfile-only AuroHub CLI graph and absolute binary path", () => {
    expect(aurohubCliPackage.dependencies).toEqual({ aurohub: "0.27.0" });
    expect(aurohubCliLock.packages?.["node_modules/aurohub"]).toMatchObject({
      integrity:
        "sha512-C8iIFtKZ2s2b8lS8LL70aDkYAzZ0Q1W4P816shyFz80gm4FJe2J3Df+Y7NqooryR7N6nuL5V7uPf+3QXorKsbQ==",
      version: "0.27.0",
    });
    expect(materializerSource).toContain("npm ci");
    expect(materializerSource).toContain('cd "${destination}"');
    expect(materializerSource).not.toContain('--prefix "${destination}"');
    expect(materializerSource).toContain("--ignore-scripts");
    expect(materializerSource).toContain("--omit=dev");
    const lockSha256 = createHash("sha256").update(aurohubCliLockBytes).digest("hex");
    expect(materializerSource).toContain(`expected_lock_sha256="${lockSha256}"`);
    expect(materializerSource).toContain("lock_sha256=");
    expect(materializerSource).toContain("integrity=${cli_integrity}");
    expect(materializerSource).toContain("cli=${cli}");
    expect(source).not.toContain("npm exec");
    expect(source).not.toMatch(/\bnpm\s+install\b/u);
    expect(source).not.toContain("AUROHUB_CLI_PACKAGE");
    expect(source).toContain("AUROTRONE_AUROHUB_CLI: ${{ steps.aurohub_cli.outputs.cli }}");
    expect(source).toContain('"${AUROTRONE_AUROHUB_CLI}" package trusted-publisher set');
  });
});
