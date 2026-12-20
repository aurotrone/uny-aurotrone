# @aurotrone/diagnostics-otel

Official OpenTelemetry diagnostics exporter for Aurotrone.

This plugin exports Aurotrone Gateway traces, metrics, and logs to an OTLP collector for observability stacks such as Grafana, Datadog, Honeycomb, New Relic, Tempo, and compatible collectors. It can also write diagnostic log records as stdout JSONL for container log pipelines.

## Install

```bash
aurotrone plugins install @aurotrone/diagnostics-otel
```

Restart the Gateway after installing or updating the plugin.

## Configure

Enable the plugin, set `diagnostics.otel.enabled` to `true`, and set the collector URL in `diagnostics.otel.endpoint`.

The full config surface, metric names, span names, and collector examples live in the docs:

- https://docs.aurotrone.ai/gateway/opentelemetry

## Package

- Plugin id: `diagnostics-otel`
- Package: `@aurotrone/diagnostics-otel`
- Minimum Aurotrone host: `2026.4.25`
