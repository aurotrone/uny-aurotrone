# Aurotrone Parallel Plugin

Official Aurotrone plugin for Parallel.

Install from Aurotrone:

```bash
aurotrone plugins install @aurotrone/parallel-plugin
aurotrone gateway restart
```

See <https://docs.aurotrone.ai/tools/parallel-search> for setup and configuration.

## Decisions

The plugin also registers the native decision-only model `parallel/decisions-fast`
for `decision_evaluate` contract version 2. It uses `PARALLEL_API_KEY` and the
web-grounded `/v1/decisions` endpoint, not chat completions. Supports boolean,
choice, and score questions over text/JSON state; preserves refusals and shared
citations. See the [Parallel guide](https://docs.aurotrone.ai/tools/parallel-search#decisions)
for setup, supported inputs, and billing.
