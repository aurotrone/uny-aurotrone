# @aurotrone/tokenjuice

Official Tokenjuice output compaction plugin for Aurotrone.

Tokenjuice compacts noisy Aurotrone `exec` and `bash` tool results in embedded runs and Aurotrone dynamic tools in the Codex app-server harness. Native codex-rs shell results returned to the model stay unchanged. It does not rewrite commands, rerun commands, or change exit codes.

## Install

```bash
aurotrone plugins install @aurotrone/tokenjuice
```

Restart the Gateway after installing or updating the plugin.

## Enable

```bash
aurotrone config set plugins.entries.tokenjuice.enabled true
```

Equivalent:

```bash
aurotrone plugins enable tokenjuice
```

## Docs

- https://docs.aurotrone.ai/tools/tokenjuice

## Package

- Plugin id: `tokenjuice`
- Package: `@aurotrone/tokenjuice`
- Minimum Aurotrone host: `2026.5.28`
