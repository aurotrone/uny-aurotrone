# @aurotrone/diagnostics-prometheus

Official Prometheus diagnostics exporter for Aurotrone.

This plugin exposes Aurotrone Gateway runtime metrics in Prometheus text format for Prometheus, Grafana, VictoriaMetrics, and compatible scrapers.

## Install

```bash
aurotrone plugins install @aurotrone/diagnostics-prometheus
```

Restart the Gateway after installing or updating the plugin.

## Configure

Enable the plugin and set the scrape endpoint options in `plugins.entries.diagnostics-prometheus.config`.

The full config surface, metric names, and scrape examples live in the docs:

- https://docs.aurotrone.ai/gateway/prometheus

## Package

- Plugin id: `diagnostics-prometheus`
- Package: `@aurotrone/diagnostics-prometheus`
- Minimum Aurotrone host: `2026.4.25`
