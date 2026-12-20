import {
  emitTrustedDiagnosticEvent,
  waitForDiagnosticEventsDrained,
} from "aurotrone/plugin-sdk/diagnostic-runtime";
import { expect, test } from "vitest";
import {
  collectTestMetrics,
  installRealOtelSdkTestHarness,
  installTestMeter,
} from "./service.real-sdk.test-support.js";
import { startOtelService } from "./service.test-helpers.js";

const sdk = installRealOtelSdkTestHarness();

test.each(["available", "unavailable"] as const)(
  "preserves %s auxiliary accounting without inventing token observations",
  async (state) => {
    const { reader } = installTestMeter();
    await startOtelService({ traces: true, metrics: true });
    emitTrustedDiagnosticEvent({
      type: "model.usage",
      provider: "fixture",
      model: "fixture-model",
      purpose: "session-activity-summary",
      usageReport: { state },
      usage: state === "available" ? { input: 0, output: 0, total: 0 } : {},
      durationMs: 25,
    });
    await waitForDiagnosticEventsDrained();
    const spans = sdk.exporter
      .getFinishedSpans()
      .filter((span) => span.name === "aurotrone.model.usage");
    expect(spans).toHaveLength(1);
    const attrs = spans[0]!.attributes;
    expect.soft(attrs).toMatchObject({ "aurotrone.usage.state": state });
    if (state === "available") {
      expect(attrs).toMatchObject({
        "aurotrone.tokens.input": 0,
        "aurotrone.tokens.output": 0,
        "aurotrone.tokens.total": 0,
      });
    } else {
      expect(
        Object.keys(attrs).filter(
          (key) => key.startsWith("aurotrone.tokens.") || key.startsWith("gen_ai.usage."),
        ),
      ).toEqual([]);
    }
    const metrics = await collectTestMetrics(reader, "aurotrone.");
    expect(metrics.find((metric) => metric.descriptor.name === "aurotrone.tokens")).toBeUndefined();
    expect(
      metrics.find((metric) => metric.descriptor.name === "aurotrone.cost.usd"),
    ).toBeUndefined();
    expect(
      metrics.find((metric) => metric.descriptor.name === "aurotrone.run.duration_ms")?.dataPoints,
    ).toMatchObject([{ value: { count: 1, sum: 25 } }]);
  },
);
