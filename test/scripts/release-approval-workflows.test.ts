import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { expectDefined } from "@aurotrone/normalization-core";
import { afterEach, expect, it } from "vitest";
import { parse } from "yaml";
import { useAutoCleanupTempDirTracker } from "../helpers/temp-dir.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

type WorkflowStep = {
  name: string;
  id?: string;
  if?: string;
  env?: Record<string, string>;
  run?: string;
  with?: Record<string, string>;
};

type WorkflowJob = {
  environment?: string;
  if?: string;
  outputs?: Record<string, string>;
  needs?: string[] | string;
  permissions?: Record<string, string>;
  steps: WorkflowStep[];
};

function requireJob(workflow: string, jobId: string): WorkflowJob {
  const data: { jobs: Record<string, WorkflowJob> } = parse(
    readFileSync(`.github/workflows/${workflow}.yml`, "utf8"),
  );
  return expectDefined(data.jobs[jobId], `${workflow}/${jobId}`);
}

function requireStep(job: WorkflowJob, name: string): WorkflowStep {
  return expectDefined(
    job.steps.find((candidate) => candidate.name === name),
    `step ${name}`,
  );
}

function containsAll(script: string | undefined, fragments: string[]) {
  for (const fragment of fragments) {
    expect(script).toContain(fragment);
  }
}

const core = "aurotrone-npm-release";
const plugin = "plugin-npm-release";
const aurohub = "plugin-aurohub-release";
const coreValidation = "validate_publish_request";
const pluginValidation = "validate_release_publish_approval";
const coreFlow = [core, coreValidation, "aurotrone"] as const;
const pluginFlow = [plugin, pluginValidation, "plugins"] as const;
const parentPolicy = "RELEASE_PUBLISH_PARENT_STATE_POLICY";
const parentEnv = {
  RELEASE_PUBLISH_RUN_ID: "${{ inputs.release_publish_run_id }}",
  RELEASE_PUBLISH_RUN_ATTEMPT: "${{ inputs.release_publish_run_attempt }}",
  EXPECTED_WORKFLOW_SHA: "${{ github.workflow_sha }}",
};
const receiptOutput = "${{ steps.receipt.outputs.parent_approval }}";

it.each([
  ["preview_plugins_aurohub", "Resolve plugin release plan", ".release-tooling"],
  ["pack_plugins_aurohub_artifacts", "Restore exact prepared AuroHub tarball", ".release-tooling"],
  ["approve_plugins_aurohub_release", "Recheck original packed publication absence", "."],
])(
  "prepares trusted verifier dependencies before original packed recovery in %s",
  (id, consumer, root) => {
    const job = requireJob(aurohub, id);
    const setup = requireStep(job, "Setup original packed verifier dependencies");
    const install = requireStep(job, "Install original packed verifier dependencies");
    expect(setup).toMatchObject({
      uses: `./${root === "." ? "" : `${root}/`}.github/actions/setup-pnpm-store-cache`,
      with: { "cache-mode": "off" },
    });
    expect(install).toMatchObject({
      "working-directory": root,
      run: "pnpm install --frozen-lockfile --prefer-offline --ignore-scripts",
    });
    expect(setup.if).toBe(install.if);
    for (const [prepared_artifact, expected] of [
      ["", false],
      ["{}", false],
      ['{"kind":"aurotrone-aurohub-original-packed"}', true],
    ] as const) {
      expect(
        runInNewContext(expectDefined(install.if, "recovery guard"), {
          inputs: { prepared_artifact },
          fromJSON: JSON.parse,
        }),
      ).toBe(expected);
    }
    expect(job.steps.indexOf(setup)).toBeLessThan(job.steps.indexOf(install));
    expect(job.steps.indexOf(install)).toBeLessThan(job.steps.indexOf(requireStep(job, consumer)));
  },
);

it("validates core parent authority with trusted tooling, never candidate code", () => {
  const job = requireJob(core, coreValidation);
  const root = tempDirs.make("release-trusted-approval-");
  const sha = "a".repeat(40);
  const branch = `release-publish/${sha.slice(0, 12)}-123`;
  mkdirSync(join(root, "scripts"));
  writeFileSync(
    join(root, "scripts/validate-release-publish-approval.mjs"),
    'throw new Error("candidate approval validator executed");\n',
  );
  writeFileSync(
    join(root, "gh"),
    `#!${process.execPath}\nconsole.log(process.env.PARENT_RUN_JSON);\n`,
    { mode: 0o755 },
  );
  const env = {
    ...process.env,
    PATH: `${root}${delimiter}${process.env.PATH ?? ""}`,
    GITHUB_ACTOR: "github-actions[bot]",
    GITHUB_REPOSITORY: "aurotrone/aurotrone",
    RELEASE_PUBLISH_RUN_ID: "123",
    EXPECTED_RUN_ATTEMPT: "1",
    EXPECTED_WORKFLOW_SHA: sha,
    EXPECTED_WORKFLOW_BRANCH: branch,
    APPROVAL_PATH: "",
    ALLOW_COMPLETED_SUCCESSFUL_PARENT: "",
  };
  const parent = {
    workflowName: "Aurotrone Release Publish [v2026.10.33]",
    headBranch: branch,
    headSha: sha,
    event: "workflow_dispatch",
    status: "in_progress",
    conclusion: null,
    runAttempt: 1,
    repository: "aurotrone/aurotrone",
    path: `.github/workflows/aurotrone-release-publish.yml@refs/tags/${branch}`,
  };
  for (const step of job.steps) {
    if (step.name === "Checkout trusted approval verifier") {
      expect(step.with).toMatchObject({
        ref: "${{ github.workflow_sha }}",
        path: "trusted-workflow",
        "sparse-checkout": "scripts",
      });
      symlinkSync(resolve("."), join(root, "trusted-workflow"), "junction");
    }
    if (step.name !== "Validate release publish approval run") {
      continue;
    }
    const script = expectDefined(step.run, "parent approval script");
    const run = (headSha: string) =>
      spawnSync("bash", ["-c", script], {
        cwd: root,
        encoding: "utf8",
        env: { ...env, PARENT_RUN_JSON: JSON.stringify({ ...parent, headSha }) },
      });
    const accepted = run(sha);
    expect(accepted.status, accepted.stderr).toBe(0);
    expect(accepted.stdout).toContain("Using release publish approval run 123");
    const rejected = run("b".repeat(40));
    expect(rejected.status).not.toBe(0);
    expect(rejected.stderr).toContain(`must use tooling SHA ${sha}`);
    return;
  }
  throw new Error("Core workflow omitted parent approval validation");
});

it("reports receipt failure before child dispatch", () => {
  const step = requireStep(
    requireJob("aurotrone-release-publish", "publish"),
    "Report approval attestation failure",
  );
  expect(step.if).toContain("steps.attest_receipt.outcome == 'failure'");
  expect(step.run).toContain("receipt written; attestation failed");
});

it.each([
  ["true", "verified exact bytes"],
  ["false", "not visible"],
  ["error", "unresolved"],
  ["timeout", "unresolved"],
])("reconciles an uncertain npm write: %s", (result, expected) => {
  const step = requireStep(
    requireJob(plugin, "publish_plugins_npm"),
    "Reconcile failed npm publication",
  );
  const root = tempDirs.make("release-readback-");
  const summary = join(root, "summary");
  const script = `timeout() {
    [[ "$1 $2 $3 $4 $5" == "--kill-after=5s 150s node scripts/plugin-npm-prepared-release.mjs registry" ]] || exit 98
    [[ " $* " == *" --route npm-readback "* ]] || exit 99
    case "$READBACK" in
      timeout) return 124 ;;
      error) echo "registry unavailable" >&2; return 1 ;;
    esac
    echo "qualified artifact ready for publication"
    echo "already_published=$READBACK" > "\${!#}"
  }
  ${step.run}`;
  const check = spawnSync("bash", ["-c", script], {
    env: {
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_RUN_ATTEMPT: "17",
      GITHUB_RUN_ID: "900",
      RUNNER_TEMP: root,
      READBACK: result,
      PACKAGE_NAME: "@aurotrone/chutes",
      PACKAGE_VERSION: "2026.12.12-beta.1",
      PUBLISH_TAG: "beta",
      PUBLISH_ROUTE: "npm-oidc",
      TARBALL_PATH: "fixture.tgz",
    },
    encoding: "utf8",
  });
  expect(check.status, check.stderr).toBe(0);
  expect(check.stdout).not.toContain("ready for publication");
  expect(check.stderr.trim()).toBe(result === "error" ? "registry unavailable" : "");
  containsAll(readFileSync(summary, "utf8"), [
    "npm-oidc publish step failed",
    "Confirm provenance separately",
    `@aurotrone/chutes@2026.12.12-beta.1: ${expected}`,
  ]);
});

it("attests and uploads the gated parent receipt before dispatching children", () => {
  const publish = requireJob("aurotrone-release-publish", "publish");
  expect(publish.environment).toBe("npm-release");
  const names = publish.steps.map((step) => step.name);
  const initializeIndex = names.indexOf("Initialize postpublish diagnostics");
  expect(initializeIndex).toBeGreaterThanOrEqual(0);
  expect(names.slice(initializeIndex + 1, initializeIndex + 4)).toEqual([
    "Write release approval receipt",
    "Attest release approval receipt",
    "Upload release approval receipt",
  ]);
  const verifyIndex = names.indexOf("Verify all prepared plugin bytes before publication");
  expect(verifyIndex).toBeGreaterThan(names.indexOf("Upload release approval receipt"));
  expect(verifyIndex).toBeLessThan(names.indexOf("Dispatch publish workflows"));
  const coreStart = requireStep(publish, "Start core npm publication");
  const coreScript = expectDefined(coreStart.run, "core publication script");
  const rosterCheck = coreScript.indexOf("'--require-published', 'true'");
  expect(rosterCheck).toBeGreaterThan(coreScript.indexOf("wait_for_run plugin-npm-release.yml"));
  expect(rosterCheck).toBeLessThan(
    coreScript.indexOf("dispatch_workflow aurotrone-npm-release.yml"),
  );
  containsAll(coreScript, [
    "'--selection-mode', 'all-publishable'",
    "env.RELEASE_NPM_DIST_TAG === 'extended-stable' ? 'extended-stable' : 'default'",
  ]);
  expect(coreStart.run).not.toContain("manifest.receiptRecovery");
  const [write, attest, upload] = publish.steps.slice(initializeIndex + 1, initializeIndex + 4);
  expect(write).toMatchObject({ id: "approval_receipt" });
  expect(write?.run).toContain("release-approval-receipt.mjs create");
  expect(attest?.with?.["subject-path"]).toBe(
    "${{ runner.temp }}/aurotrone-release-approval/approval.json",
  );
  expect(upload?.with).toMatchObject({
    name: "${{ steps.approval_receipt.outputs.artifact_name }}",
    path: "${{ runner.temp }}/aurotrone-release-approval/approval.json",
    "if-no-files-found": "error",
  });
});

it("binds sealed AuroHub recovery to its detached parent without blocking core publication", () => {
  const publish = requireJob("aurotrone-release-publish", "publish");
  const names = publish.steps.map((step) => step.name);
  expect(names.indexOf("Seal AuroHub recovery request")).toBeGreaterThan(
    names.indexOf("Upload release approval receipt"),
  );
  expect(names.indexOf("Upload AuroHub recovery request")).toBeLessThan(
    names.indexOf("Dispatch publish workflows"),
  );
  const seal = requireStep(publish, "Seal AuroHub recovery request");
  containsAll(seal.run, [
    "original_child_run_id: env.ORIGINAL_AUROHUB_RUN_ID",
    "original_child_run_attempt: env.ORIGINAL_AUROHUB_RUN_ATTEMPT",
    "plugins: env.PLUGIN_PUBLISH_SCOPE === 'selected' ? env.PLUGINS : ''",
    "release_publish_run_id: env.GITHUB_RUN_ID",
    "release_publish_run_attempt: env.GITHUB_RUN_ATTEMPT",
    "full_release_validation_run_id: env.FULL_RELEASE_VALIDATION_RUN_ID",
    "full_release_validation_run_attempt: env.FULL_RELEASE_VALIDATION_RUN_ATTEMPT",
  ]);
  const upload = requireStep(publish, "Upload AuroHub recovery request");
  expect(upload.with?.name).toBe(
    "aurotrone-aurohub-recovery-request-${{ github.run_id }}-${{ github.run_attempt }}",
  );
  const dispatch = requireStep(publish, "Dispatch publish workflows");
  containsAll(dispatch.run, [
    "aurohub-recovery-request/dispatch.json",
    "dispatch_workflow plugin-aurohub-recovery.yml",
  ]);
  const plan = requireStep(publish, "Resolve AuroHub release plan");
  containsAll(plan.run, [
    "aurohub-prepared-artifact.mjs original",
    '--request "$RUNNER_TEMP/aurohub-recovery-request/dispatch.json"',
    'plan_args+=(--prepared-artifact "$original_prepared")',
    '&& -z "${original_prepared}"',
  ]);
  expect(plan.run?.indexOf("aurohub-prepared-artifact.mjs original")).toBeLessThan(
    plan.run?.indexOf("aurotrone-release-aurohub-plan.ts") ?? -1,
  );
  expect(dispatch.run).toContain('.normal.inputs.prepared_artifact // ""');
  const authorization = requireStep(
    publish,
    "Authorize original-byte AuroHub package transactions",
  );
  containsAll(authorization.run, ["set -euo pipefail", "verify_release_tag_target"]);
  expect(authorization.run?.indexOf("check-absent")).toBeLessThan(
    authorization.run?.indexOf("aurohub-parent-authorization.mjs authorize") ?? -1,
  );
  expect(authorization.if).toContain("inputs.original_aurohub_run_id != ''");
  expect(requireStep(publish, "Authorize exact AuroHub package transactions").if).toContain(
    "inputs.original_aurohub_run_id == ''",
  );
  const detached = requireStep(publish, "Complete AuroHub publish workflows");
  const detachedScript = expectDefined(detached.run, "detached completion script");
  const originalReadback = detachedScript.indexOf("aurohub-postpublish.mjs");
  expect(originalReadback).toBeGreaterThan(
    detachedScript.indexOf("wait_for_run_background plugin-aurohub-release.yml"),
  );
  expect(originalReadback).toBeGreaterThan(detachedScript.indexOf('wait "${aurohub_pid}"'));
  containsAll(detachedScript, [
    "wait_for_run_background plugin-aurohub-release.yml",
    "PARENT_STATE_POLICY=sealed-producer",
    "wait_for_run plugin-aurohub-recovery.yml",
  ]);
  for (const name of ["Start core npm publication", "Complete publish workflows"]) {
    const step = requireStep(publish, name);
    expect(step.if).toContain("inputs.release_profile != 'aurohub-only'");
    expect(step.run).not.toMatch(/aurohub-postpublish|wait_for_run[^\n]*plugin-aurohub/);
  }
  for (const step of [
    authorization,
    requireStep(publish, "Authorize exact AuroHub package transactions"),
    detached,
  ]) {
    expect(step.if).toContain("inputs.release_profile == 'aurohub-only'");
    expect(step.run).not.toMatch(/wait_for_run[^\n]*(?:plugin|aurotrone)-npm-release/);
  }
  const approve = requireJob(aurohub, "approve_plugins_aurohub_release");
  const approveNames = approve.steps.map((step) => step.name);
  expect(approveNames.indexOf("Recheck original packed publication absence")).toBeGreaterThan(
    approveNames.indexOf("Wait for the release parent's AuroHub authorization"),
  );
  containsAll(requireStep(approve, "Recheck original packed publication absence").run, [
    "aurotrone-aurohub-original-packed",
    "aurohub-prepared-artifact.mjs check-absent",
  ]);
  expect(readFileSync("scripts/lib/release-publish-children.sh", "utf8")).toContain(
    "plugin-aurohub-recovery.yml) output_key=aurohub_recovery_run_id; env_key=CHILD_AUROHUB_RECOVERY_RUN_ID",
  );
});

it.each([
  [plugin, pluginValidation],
  [core, coreValidation],
  [aurohub, pluginValidation],
])("%s verifies the parent receipt and attestation for bot dispatches", (workflow, jobId) => {
  const job = requireJob(workflow, jobId);
  expect(job.permissions?.attestations).toBe("read");
  const step = job.steps.find((entry) => entry.name === "Verify release approval receipt");
  expect(step?.if).toBeUndefined();
  expect(step).toMatchObject({
    name: "Verify release approval receipt",
    id: "receipt",
    env: {
      GH_TOKEN: "${{ github.token }}",
      ...parentEnv,
      EXPECTED_WORKFLOW_BRANCH: "${{ inputs.release_publish_branch || github.ref_name }}",
      EXPECTED_WORKFLOW_FULL_REF:
        workflow === aurohub
          ? "${{ inputs.release_publish_full_ref }}"
          : "${{ inputs.release_publish_full_ref || github.ref }}",
      ...(workflow === aurohub ? { RELEASE_PUBLISH_PARENT_STATE_POLICY: "active-or-success" } : {}),
      ...(workflow === core
        ? {
            RELEASE_TAG: "${{ inputs.tag }}",
            RELEASE_NPM_DIST_TAG: "${{ inputs.npm_dist_tag }}",
          }
        : {
            RELEASE_TARGET_SHA: `\${{ needs.${workflow === plugin ? "preview_plugins_npm" : "preview_plugins_aurohub"}.outputs.ref_revision }}`,
          }),
    },
  });
  containsAll(step?.run, [
    'if [[ "${GITHUB_ACTOR}" != "github-actions[bot]" ]]; then',
    "release-approval-receipt.mjs verify",
    'gh attestation verify "$RUNNER_TEMP/aurotrone-release-approval/approval.json"',
    '--signer-workflow "$GITHUB_REPOSITORY/.github/workflows/aurotrone-release-publish.yml"',
    '--signer-digest "$EXPECTED_WORKFLOW_SHA"',
    '--source-digest "$EXPECTED_WORKFLOW_SHA"',
    '--source-ref "$EXPECTED_WORKFLOW_FULL_REF"',
    "--deny-self-hosted-runners",
  ]);
  if (workflow === core) {
    expect(requireStep(job, "Checkout trusted approval verifier").with).toMatchObject({
      ref: "${{ github.workflow_sha }}",
      path: "trusted-workflow",
      "sparse-checkout": "scripts",
    });
    expect(step?.run).toContain(
      "node trusted-workflow/scripts/release-approval-receipt.mjs verify",
    );
  }
});

it.each([coreFlow, pluginFlow])(
  "%s requires human approval or a verified receipt before publication",
  (workflow, validationId, owner) => {
    const approvalId = `approve_${owner}_npm_release`;
    const mutationName = owner === "aurotrone" ? "Publish" : "Publish with trusted publisher";
    const approval = requireJob(workflow, approvalId);
    const publish = requireJob(workflow, `publish_${owner}_npm`);
    expect(requireJob(workflow, validationId).outputs?.parent_approval).toBe(receiptOutput);
    expect(approval).toMatchObject({
      environment: "npm-release",
      steps: [{ run: expect.stringMatching(/^echo /) }],
    });
    expect(approval.permissions).toEqual({ contents: "read" });
    expect(publish.needs).toContain(approvalId);
    expect(publish.if).toContain("always() && !cancelled()");
    const evaluate = (
      expression: string | undefined,
      parentApproval: string,
      approvalResult: string,
      validationResult = "success",
      preflight = false,
      cancelled = false,
      hasCandidates = "true",
    ) =>
      runInNewContext(expression!.replace(/^\$\{\{|\}\}$/gu, ""), {
        always: () => true,
        cancelled: () => cancelled,
        github: { event_name: "workflow_dispatch" },
        inputs: { preflight_only: preflight, prepared_artifact: "" },
        needs: {
          [validationId]: {
            result: validationResult,
            outputs: { parent_approval: parentApproval },
          },
          [approvalId]: { result: approvalResult },
          preview_plugins_npm: { result: "success", outputs: { has_candidates: hasCandidates } },
          preview_plugin_pack: { result: "success" },
          verify_plugin_npm_preflight: { result: "success" },
        },
      });
    expect(evaluate(approval.if, "", "skipped")).toBe(true);
    expect(evaluate(approval.if, "receipt", "skipped")).toBe(false);
    expect(evaluate(approval.if, "", "skipped", "failure")).toBe(false);
    expect(evaluate(approval.if, "", "skipped", "success", true)).toBe(false);
    for (const [receipt, result, allowed] of [
      ["", "success", true],
      ["receipt", "skipped", true],
      ["", "skipped", false],
      ["receipt", "failure", false],
      ["receipt", "cancelled", false],
    ] as const) {
      expect(evaluate(publish.if, receipt, result), `${receipt}/${result}`).toBe(allowed);
    }
    expect(evaluate(publish.if, "receipt", "skipped", "failure")).toBe(false);
    expect(evaluate(publish.if, "receipt", "skipped", "success", true)).toBe(false);
    expect(evaluate(publish.if, "receipt", "skipped", "success", false, true)).toBe(false);
    if (workflow === plugin) {
      expect(evaluate(approval.if, "", "skipped", "success", false, false, "false")).toBe(false);
      expect(evaluate(publish.if, "receipt", "skipped", "success", false, false, "false")).toBe(
        false,
      );
    }
    const wait = requireStep(publish, "Wait for the release parent's npm authorization");
    expect(wait).toMatchObject({
      if: `needs.${validationId}.outputs.parent_approval == 'receipt'`,
      env: {
        GH_TOKEN: "${{ github.token }}",
        ...parentEnv,
      },
      run: `node ${workflow === core ? "trusted-workflow/" : ""}scripts/release-approval-receipt.mjs wait-npm-authorization`,
    });
    const names = publish.steps.map((step) => step.name);
    expect(names.indexOf(wait.name)).toBeLessThan(names.indexOf(mutationName));
    const checkout = requireStep(
      publish,
      workflow === core
        ? "Checkout trusted validation verifier"
        : "Checkout trusted publication tooling",
    );
    expect(checkout.with?.ref).toBe("${{ github.workflow_sha }}");
    expect(names.indexOf(checkout.name)).toBeLessThan(names.indexOf(wait.name));
  },
);

it.each([
  [coreFlow, "Publish", parentPolicy],
  [pluginFlow, "Publish with trusted publisher", `AUROTRONE_${parentPolicy}`],
  [pluginFlow, "Publish approved bootstrap tarball", parentPolicy],
] as const)(
  "%s %s re-verifies a live parent before npm publish on the receipt route (%s)",
  ([workflow, validationId, owner], stepName, policyVariable) => {
    const job = requireJob(workflow, `publish_${owner}_npm`);
    const publish = requireStep(job, stepName);
    const policyExpression = expectDefined(publish.env?.[policyVariable], "parent state policy");
    const policyFor = (parentApproval: string, actor: string) =>
      runInNewContext(policyExpression.replace(/^\$\{\{|\}\}$/gu, ""), {
        github: { actor },
        inputs: { release_publish_run_id: "67890" },
        needs: { [validationId]: { outputs: { parent_approval: parentApproval } } },
      });
    const bot = "github-actions[bot]";
    expect(policyFor("receipt", bot)).toBe("active");
    expect(policyFor("", "release-manager")).toBe("manual-recovery");
    if (workflow === plugin) {
      expect(policyFor("", bot)).toBe("active-or-failure");
    }

    const script = expectDefined(publish.run, "publication script");
    if (workflow === core) {
      const publishes =
        script.match(/bash trusted-workflow\/scripts\/aurotrone-npm-publish\.sh --publish/gu) ?? [];
      expect(publishes).toHaveLength(2);
      const wrapper = readFileSync("scripts/aurotrone-npm-publish.sh", "utf8");
      expect(wrapper).toContain("--verify-publication-authority");
      const authority = readFileSync("scripts/npm-preflight-tooling-identity.mjs", "utf8");
      containsAll(authority, [
        "releasePublishParentStatePolicy: env.RELEASE_PUBLISH_PARENT_STATE_POLICY",
        "verifyReleaseToolingIdentity(publicationAuthority)",
      ]);
    } else {
      const verified = script.indexOf(`--release-publish-parent-state-policy "$${policyVariable}"`);
      expect(verified).toBeGreaterThan(-1);
      expect(verified).toBeLessThan(script.indexOf("npm publish"));
    }
  },
);

it("replaces only the AuroHub human gate after parent receipt verification succeeds", () => {
  const validate = requireJob(aurohub, pluginValidation);
  const approve = requireJob(aurohub, "approve_plugins_aurohub_release");
  expect(validate.outputs?.parent_approval).toBe(receiptOutput);
  expect(approve).toMatchObject({
    environment:
      "${{ needs.validate_release_publish_approval.outputs.parent_approval != 'receipt' && 'aurohub-plugin-release' || '' }}",
    if: expect.stringContaining("needs.validate_release_publish_approval.result == 'success'"),
  });
  const receiptRoute =
    "needs.validate_release_publish_approval.outputs.parent_approval == 'receipt'";
  const wait = requireStep(approve, "Wait for the release parent's AuroHub authorization");
  expect(wait).toMatchObject({
    if: receiptRoute,
    env: parentEnv,
    run: "node scripts/release-approval-receipt.mjs wait-aurohub-authorization",
  });
  for (const name of ["Checkout trusted release tooling", "Setup Node"]) {
    expect(requireStep(approve, name).if).toContain(receiptRoute);
  }
  const publish = requireJob(aurohub, "publish_plugins_aurohub");
  expect(publish?.needs).toContain("approve_plugins_aurohub_release");
  expect(publish?.if).toContain("needs.approve_plugins_aurohub_release.result == 'success'");
});
