import {
  formatCacheMisses,
  formatRuntimeCacheCount as formatOptionalCount,
} from "./agentic-parity-cache-usage.js";
import type { QaParitySuiteSummary } from "./agentic-parity-report.js";
import { pushQaReportListSection } from "./report.js";
import type { RuntimeId } from "./runtime-id.js";
import {
  hasCompleteCodexYieldUsage,
  normalizeRuntimePair,
  resolveRuntimeParityUsagePolicy,
  runtimeParityCellStatus,
} from "./runtime-parity.js";
import type { RuntimeParityCell, RuntimeParityResult } from "./runtime-parity.types.js";

type ProcessedTokenEvidence = "measured" | "derived" | "unavailable";

const DEFAULT_THRESHOLD_PERCENT = 15;
const ZERO_AGGREGATE_RUNTIME = {
  totalTokens: 0,
  processedTokens: 0,
  processedTokenEvidence: "unavailable",
  cacheReadTokens: null,
  cacheWriteTokens: null,
  cacheMissCount: null,
  cacheMissInputTokens: null,
  p50PerScenario: 0,
  p90PerScenario: 0,
} as const;
const ZERO_AGGREGATE = {
  aurotrone: { ...ZERO_AGGREGATE_RUNTIME },
  codex: { ...ZERO_AGGREGATE_RUNTIME },
  deltaPercent: 0,
  flaggedScenarios: [],
  savingsScenarios: [],
};

function normalizeTokenCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function deltaPercent(aurotroneTotalTokens: number, codexTotalTokens: number): number {
  if (aurotroneTotalTokens === 0) {
    return codexTotalTokens === 0 ? 0 : 100;
  }
  return ((codexTotalTokens - aurotroneTotalTokens) / aurotroneTotalTokens) * 100;
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = values.toSorted((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function formatPercent(value: number) {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}%`;
}

function formatProcessedCount(
  usage: Pick<TokenEfficiencyRuntimeUsage, "processedTokens" | "processedTokenEvidence">,
): string {
  return usage.processedTokenEvidence === "unavailable" ? "N/A" : String(usage.processedTokens);
}

function formatProcessedDelta(params: {
  deltaPercent: number;
  aurotrone: Pick<TokenEfficiencyRuntimeUsage, "processedTokenEvidence">;
  codex: Pick<TokenEfficiencyRuntimeUsage, "processedTokenEvidence">;
}): string {
  return params.aurotrone.processedTokenEvidence === "unavailable" ||
    params.codex.processedTokenEvidence === "unavailable"
    ? "N/A"
    : formatPercent(params.deltaPercent);
}

function runtimeUsage(cell: RuntimeParityCell) {
  const inputTokens = normalizeTokenCount(cell.usage.inputTokens);
  const outputTokens = normalizeTokenCount(cell.usage.outputTokens);
  const totalTokens = normalizeTokenCount(cell.usage.totalTokens);
  const cacheReadTokens =
    cell.usage.cacheRead === undefined ? null : normalizeTokenCount(cell.usage.cacheRead);
  const cacheWriteTokens =
    cell.usage.cacheWrite === undefined ? null : normalizeTokenCount(cell.usage.cacheWrite);
  const cacheDiagnostics = cell.cacheDiagnostics;
  const baseProcessedTokens = inputTokens + outputTokens;
  const completeCacheTelemetry =
    cacheDiagnostics === undefined ||
    cacheDiagnostics.cacheTelemetryTurns === cacheDiagnostics.assistantTurns;
  const unaccountedCacheTokens =
    totalTokens - baseProcessedTokens - (cacheReadTokens ?? 0) - (cacheWriteTokens ?? 0);
  let processedTokens = baseProcessedTokens;
  let processedTokenEvidence: ProcessedTokenEvidence = "unavailable";
  if (
    cacheWriteTokens !== null &&
    unaccountedCacheTokens >= 0 &&
    (cacheReadTokens === null || unaccountedCacheTokens === 0) &&
    (completeCacheTelemetry || unaccountedCacheTokens === 0)
  ) {
    processedTokens += cacheWriteTokens;
    processedTokenEvidence = "measured";
  } else if (cacheReadTokens !== null && cacheWriteTokens === null && completeCacheTelemetry) {
    const derivedCacheWriteTokens = totalTokens - baseProcessedTokens - cacheReadTokens;
    if (derivedCacheWriteTokens >= 0) {
      processedTokens += derivedCacheWriteTokens;
      processedTokenEvidence = "derived";
    }
  } else if (totalTokens === baseProcessedTokens) {
    processedTokenEvidence = "derived";
  }
  return {
    runtimeSelection: cell.runtimeSelection,
    cacheEvidenceComplete: cacheDiagnostics?.evidenceComplete === true,
    usageRuntimes: cell.usageRuntimes,
    inputTokens,
    outputTokens,
    totalTokens,
    processedTokens,
    processedTokenEvidence,
    cacheReadTokens,
    cacheWriteTokens,
    cacheMisses:
      cacheDiagnostics && cacheDiagnostics.cacheTelemetryTurns > 0
        ? cacheDiagnostics.cacheMisses
        : null,
    unmeasuredPostWarmTurns: cacheDiagnostics?.unmeasuredPostWarmTurns ?? null,
    toolCallCount: cell.toolCalls.length,
  };
}

type TokenEfficiencyRuntimeUsage = ReturnType<typeof runtimeUsage>;

function toolNamesForCells(aurotrone: RuntimeParityCell, codex: RuntimeParityCell): string[] {
  return [
    ...new Set([...aurotrone.toolCalls, ...codex.toolCalls].map((call) => call.tool)),
  ].toSorted((left, right) => left.localeCompare(right));
}

function buildRow(params: {
  result: RuntimeParityResult;
  usageSource: "live-usage" | "mock-estimate";
}) {
  const aurotrone = runtimeUsage(params.result.cells.aurotrone);
  const codex = runtimeUsage(params.result.cells.codex);
  const comparable =
    aurotrone.processedTokenEvidence !== "unavailable" &&
    codex.processedTokenEvidence !== "unavailable";
  const delta = comparable ? deltaPercent(aurotrone.processedTokens, codex.processedTokens) : 0;
  const flagged = params.usageSource === "live-usage" && delta > DEFAULT_THRESHOLD_PERCENT;
  const classification =
    delta > DEFAULT_THRESHOLD_PERCENT
      ? "regression"
      : delta < -DEFAULT_THRESHOLD_PERCENT
        ? "savings"
        : "neutral";
  return {
    scenarioId: params.result.scenarioId,
    usageSource: params.usageSource,
    aurotrone,
    codex,
    deltaPercent: delta,
    classification,
    flagged,
    toolsUsed: toolNamesForCells(params.result.cells.aurotrone, params.result.cells.codex),
  };
}

type TokenEfficiencyRow = ReturnType<typeof buildRow>;

function sumKnownCounts(values: readonly (number | null)[]): number | null {
  let total = 0;
  for (const value of values) {
    if (value === null) {
      return null;
    }
    total += value;
  }
  return total;
}

function buildAggregateRuntime(rows: readonly TokenEfficiencyRow[], runtime: RuntimeId) {
  const usages = rows.map((row) => row[runtime]);
  const processedTotals = usages.map((usage) => usage.processedTokens);
  const processedTokenEvidence: ProcessedTokenEvidence = usages.some(
    (usage) => usage.processedTokenEvidence === "unavailable",
  )
    ? "unavailable"
    : usages.some((usage) => usage.processedTokenEvidence === "derived")
      ? "derived"
      : "measured";
  return {
    totalTokens: usages.reduce((sum, usage) => sum + usage.totalTokens, 0),
    processedTokens: processedTotals.reduce((sum, value) => sum + value, 0),
    processedTokenEvidence,
    cacheReadTokens: sumKnownCounts(usages.map((usage) => usage.cacheReadTokens)),
    cacheWriteTokens: sumKnownCounts(usages.map((usage) => usage.cacheWriteTokens)),
    cacheMissCount: sumKnownCounts(
      usages.map((usage) =>
        usage.unmeasuredPostWarmTurns?.length ? null : (usage.cacheMisses?.length ?? null),
      ),
    ),
    cacheMissInputTokens: sumKnownCounts(
      usages.map((usage) =>
        usage.unmeasuredPostWarmTurns?.length
          ? null
          : (usage.cacheMisses?.reduce((sum, cacheMiss) => sum + cacheMiss.inputTokens, 0) ?? null),
      ),
    ),
    p50PerScenario:
      processedTokenEvidence === "unavailable" ? null : percentile(processedTotals, 50),
    p90PerScenario:
      processedTokenEvidence === "unavailable" ? null : percentile(processedTotals, 90),
  };
}

function buildAggregate(rows: readonly TokenEfficiencyRow[]) {
  const aurotrone = buildAggregateRuntime(rows, "aurotrone");
  const codex = buildAggregateRuntime(rows, "codex");
  const comparable =
    aurotrone.processedTokenEvidence !== "unavailable" &&
    codex.processedTokenEvidence !== "unavailable";
  return {
    aurotrone,
    codex,
    deltaPercent: comparable ? deltaPercent(aurotrone.processedTokens, codex.processedTokens) : 0,
    flaggedScenarios: rows.filter((row) => row.flagged).map((row) => row.scenarioId),
    savingsScenarios: rows
      .filter((row) => row.classification === "savings")
      .map((row) => row.scenarioId),
  };
}

function liveEvidenceFailures(row: TokenEfficiencyRow): string[] {
  const failures: string[] = [];
  for (const runtime of ["aurotrone", "codex"] as const) {
    if (row[runtime].processedTokenEvidence === "unavailable") {
      failures.push(
        `${row.scenarioId} ${runtime} live processed-token usage cannot be verified from cache-write telemetry or coherent cache-read totals`,
      );
    }
  }
  return failures;
}

function liveCaptureFailures(
  scenarioId: string,
  runtime: RuntimeId,
  cell: RuntimeParityResult["cells"][RuntimeId],
): string[] {
  const { usage, runtimeSelection, usageRuntimes } = cell;
  const failures: string[] = [];
  const status = runtimeParityCellStatus(cell);
  if (status !== "pass") {
    failures.push(`${scenarioId} ${runtime}: status=${status}; unsuccessful pair excluded.`);
  }
  if (usage.totalTokens === 0) {
    failures.push(`${scenarioId} ${runtime} live usage totalTokens=0`);
  }
  if (
    runtimeSelection !== "configured" ||
    usageRuntimes?.length !== 1 ||
    usageRuntimes[0] !== runtime
  ) {
    failures.push(
      `${scenarioId} ${runtime}: expected configured ${runtime} usage, selection=${runtimeSelection ?? "unknown"}, observed=${usageRuntimes?.join(",") || "unknown"}`,
    );
  }
  for (const key of ["inputTokens", "outputTokens", "totalTokens"] as const) {
    const value: unknown = usage[key];
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      !Number.isInteger(value) ||
      value < 0
    ) {
      failures.push(`${scenarioId} ${runtime} live usage ${key} must be a non-negative integer`);
    }
  }
  return failures;
}

export function buildTokenEfficiencyReport(params: {
  summary: QaParitySuiteSummary;
  generatedAt?: string;
}) {
  const providerMode = params.summary.run?.providerMode;
  const runtimePair = normalizeRuntimePair(params.summary.run?.runtimePair);
  const liveUsage = providerMode?.startsWith("live-") === true;
  const usageSource: TokenEfficiencyRow["usageSource"] = liveUsage ? "live-usage" : "mock-estimate";
  const parityResults = params.summary.scenarios
    .map((scenario) => scenario.runtimeParity)
    .filter((result): result is RuntimeParityResult => Boolean(result));

  const missingCaptures = liveUsage
    ? params.summary.scenarios
        .filter((scenario) => !scenario.runtimeParity)
        .map((scenario) => `${scenario.name}: runtime parity capture missing`)
    : [];
  const notApplicableScenarios = parityResults.flatMap((result) => {
    const usage = resolveRuntimeParityUsagePolicy(result.runtimeParityUsage);
    return usage.expectation === "not-applicable"
      ? [{ scenarioId: result.scenarioId, reason: usage.reason }]
      : [];
  });
  const usageApplicableResults = parityResults.filter(
    (result) =>
      resolveRuntimeParityUsagePolicy(result.runtimeParityUsage).expectation ===
      "assistant-message-required",
  );
  if (usageApplicableResults.length === 0) {
    const noApplicableReason =
      parityResults.length === 0
        ? "No runtime parity captures were present in the suite summary."
        : "No usage-applicable runtime parity captures were present in the suite summary.";
    return {
      status: liveUsage ? "evaluated" : "skipped",
      runtimePair,
      generatedAt: params.generatedAt ?? new Date().toISOString(),
      ...(providerMode ? { providerMode } : {}),
      thresholdPercent: DEFAULT_THRESHOLD_PERCENT,
      rows: [],
      notApplicableScenarios,
      aggregate: ZERO_AGGREGATE,
      pass: !liveUsage,
      costDiagnosticPass: !liveUsage,
      failures: liveUsage ? [noApplicableReason, ...missingCaptures] : [],
      cachePass: liveUsage ? false : undefined,
      cacheFailures: liveUsage ? [noApplicableReason, ...missingCaptures] : [],
      ...(liveUsage ? {} : { skipReason: noApplicableReason }),
      notes: [
        parityResults.length === 0
          ? "Token efficiency requires runtime-pair summaries with RuntimeParityResult cells."
          : "Token efficiency requires at least one assistant-message usage capture.",
      ],
    } as const;
  }

  const captureFailures: string[] = [];
  const measuredResults = usageApplicableResults.filter((result) => {
    if (!liveUsage) {
      return true;
    }
    const failures = runtimePair.flatMap((runtime) =>
      liveCaptureFailures(result.scenarioId, runtime, result.cells[runtime]),
    );
    if (!failures.length && !hasCompleteCodexYieldUsage(result.cells.codex)) {
      const captured = buildRow({ result, usageSource });
      failures.push(
        `${result.scenarioId} codex: missing billed assistant usage for a sessions_yield turn; pair excluded. Captured processed tokens: aurotrone=${formatProcessedCount(captured.aurotrone)}, codex=${formatProcessedCount(captured.codex)}${captured.flagged ? ` (already ${formatPercent(captured.deltaPercent)} vs Aurotrone, above the ${DEFAULT_THRESHOLD_PERCENT}% threshold)` : ""}.`,
      );
    }
    captureFailures.push(...failures);
    return failures.length === 0;
  });
  const rows = measuredResults.map((result) =>
    buildRow({
      result,
      usageSource,
    }),
  );
  const aggregate = rows.length ? buildAggregate(rows) : ZERO_AGGREGATE;
  const evidenceFailures: string[] = [];
  const failures = rows.flatMap((row) => {
    const rowFailures = liveUsage ? liveEvidenceFailures(row) : [];
    evidenceFailures.push(...rowFailures);
    if (row.flagged) {
      rowFailures.push(
        `${row.scenarioId} token delta=${formatPercent(row.deltaPercent)} exceeds ${DEFAULT_THRESHOLD_PERCENT.toFixed(1)}% Codex increase threshold`,
      );
    }
    return rowFailures;
  });
  failures.push(...missingCaptures, ...captureFailures);
  evidenceFailures.push(...missingCaptures, ...captureFailures);
  const cacheFailures = [...evidenceFailures];
  if (liveUsage) {
    for (const row of rows) {
      for (const runtime of runtimePair) {
        const diagnostic = row[runtime];
        if (!diagnostic.cacheEvidenceComplete) {
          cacheFailures.push(
            `${row.scenarioId} ${runtime}: transcript cache evidence missing or incomplete`,
          );
        }
        if (diagnostic.unmeasuredPostWarmTurns?.length) {
          cacheFailures.push(`${row.scenarioId} ${runtime}: post-warm cache usage is unmeasured`);
        }
        if (diagnostic.cacheMisses?.length) {
          cacheFailures.push(
            `${row.scenarioId} ${runtime}: measured zero-read cache loss after warmth`,
          );
        }
      }
    }
  }

  return {
    status: liveUsage ? "evaluated" : "estimated",
    ...(liveUsage && rows.length ? { runtimeSelection: "configured" as const } : {}),
    runtimePair,
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    ...(providerMode ? { providerMode } : {}),
    thresholdPercent: DEFAULT_THRESHOLD_PERCENT,
    rows,
    notApplicableScenarios,
    aggregate,
    pass: liveUsage ? cacheFailures.length === 0 : failures.length === 0,
    costDiagnosticPass: failures.length === 0,
    failures,
    cachePass: liveUsage ? cacheFailures.length === 0 : undefined,
    cacheFailures,
    skipReason: undefined,
    notes: [
      "Token totals are read from RuntimeParityCell.usage, which is captured from normalized AssistantMessage.usage.",
      "Efficiency deltas and percentiles compare newly processed uncached input, cache-write input, and output; reused cached input remains separately reported and never masks a regression.",
      "Missing cache-write counts are derived only when measured cache reads and coherent usage totals prove the exact processed input; otherwise live efficiency proof fails.",
      "The live cache verdict detects measured zero-read losses only after warmth in the same session, provider/model and committed compaction segment; partial read decreases remain diagnostic.",
      "Codex savings are reported as savings and do not fail the gate; only positive Codex-over-Aurotrone live deltas exceed the threshold.",
      usageSource === "mock-estimate"
        ? "Mock-provider token totals are labeled as estimates and do not block the token-efficiency gate."
        : "Cost accounting uses normalized assistant usage; auxiliary compaction usage stays with the session accounting owner, outside conversational cache warmth.",
    ],
  } as const;
}

type TokenEfficiencyReport = ReturnType<typeof buildTokenEfficiencyReport>;

export function renderTokenEfficiencyMarkdownReport(report: TokenEfficiencyReport): string {
  const lines = [
    `# Aurotrone Runtime Token Efficiency - ${report.runtimePair[0]} vs ${report.runtimePair[1]}`,
    "",
    `- Generated at: ${report.generatedAt}`,
    ...(report.providerMode ? [`- Provider mode: ${report.providerMode}`] : []),
    `- Verdict: ${report.status === "skipped" ? "skipped" : report.pass ? "pass" : "fail"}`,
    `- Usage source: ${report.rows[0]?.usageSource ?? "none"}`,
    ...(report.rows[0]?.usageSource === "live-usage"
      ? ["- Runtime selection: configured (verified against assistant usage)"]
      : []),
    `- Threshold: Codex processed-token increase > ${report.thresholdPercent.toFixed(1)}%`,
    "",
  ];

  if (report.skipReason) {
    lines.push(`- Skip reason: ${report.skipReason}`, "");
  }
  if (report.cachePass !== undefined) {
    lines.push(
      `- Cache continuity gate: ${report.cachePass ? "pass" : "fail"}`,
      "- Cross-runtime cost comparison is diagnostic only.",
      "",
    );
    pushQaReportListSection(lines, "Cache Continuity Failures", report.cacheFailures);
  }

  lines.push(
    "## Aggregate Metrics",
    "",
    "| Runtime | Processed tokens | Total tokens | Cached input | Cache writes | Post-warm cache misses | p50 per scenario | p90 per scenario |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    `| aurotrone | ${formatProcessedCount(report.aggregate.aurotrone)} | ${report.aggregate.aurotrone.totalTokens} | ${formatOptionalCount(report.aggregate.aurotrone.cacheReadTokens)} | ${formatOptionalCount(report.aggregate.aurotrone.cacheWriteTokens)} | ${formatOptionalCount(report.aggregate.aurotrone.cacheMissCount)} | ${formatOptionalCount(report.aggregate.aurotrone.p50PerScenario)} | ${formatOptionalCount(report.aggregate.aurotrone.p90PerScenario)} |`,
    `| codex | ${formatProcessedCount(report.aggregate.codex)} | ${report.aggregate.codex.totalTokens} | ${formatOptionalCount(report.aggregate.codex.cacheReadTokens)} | ${formatOptionalCount(report.aggregate.codex.cacheWriteTokens)} | ${formatOptionalCount(report.aggregate.codex.cacheMissCount)} | ${formatOptionalCount(report.aggregate.codex.p50PerScenario)} | ${formatOptionalCount(report.aggregate.codex.p90PerScenario)} |`,
    `| delta | ${formatProcessedDelta({ deltaPercent: report.aggregate.deltaPercent, aurotrone: report.aggregate.aurotrone, codex: report.aggregate.codex })} |  |  |  |  |  |  |`,
    "",
  );

  if (report.rows.length > 0) {
    lines.push(
      "## Scenario Efficiency",
      "",
      "| Scenario | Source | Aurotrone processed/in/out/cached/written/total/tools | Codex processed/in/out/cached/written/total/tools | Processed-token delta | Classification | Flagged | Aurotrone cache misses | Codex cache misses | Tools used |",
      "| --- | --- | ---: | ---: | ---: | --- | --- | --- | --- | --- |",
    );
    for (const row of report.rows) {
      lines.push(
        `| ${row.scenarioId} | ${row.usageSource} | ${formatProcessedCount(row.aurotrone)}/${row.aurotrone.inputTokens}/${row.aurotrone.outputTokens}/${formatOptionalCount(row.aurotrone.cacheReadTokens)}/${formatOptionalCount(row.aurotrone.cacheWriteTokens)}/${row.aurotrone.totalTokens}/${row.aurotrone.toolCallCount} | ${formatProcessedCount(row.codex)}/${row.codex.inputTokens}/${row.codex.outputTokens}/${formatOptionalCount(row.codex.cacheReadTokens)}/${formatOptionalCount(row.codex.cacheWriteTokens)}/${row.codex.totalTokens}/${row.codex.toolCallCount} | ${formatProcessedDelta({ deltaPercent: row.deltaPercent, aurotrone: row.aurotrone, codex: row.codex })} | ${row.classification} | ${row.flagged ? "yes" : "no"} | ${formatCacheMisses(row.aurotrone.cacheMisses, row.aurotrone.unmeasuredPostWarmTurns, "input")} | ${formatCacheMisses(row.codex.cacheMisses, row.codex.unmeasuredPostWarmTurns, "input")} | ${row.toolsUsed.join(", ")} |`,
      );
    }
    lines.push("");
  }

  if (report.notApplicableScenarios.length > 0) {
    pushQaReportListSection(
      lines,
      "Usage Not Applicable",
      report.notApplicableScenarios.map((scenario) => `${scenario.scenarioId}: ${scenario.reason}`),
    );
  }

  if (report.failures.length > 0) {
    pushQaReportListSection(lines, "Cost Comparison Findings", report.failures);
  }

  pushQaReportListSection(lines, "Notes", report.notes);

  return lines.join("\n");
}
