# Aurotrone Voyage Provider

Official Aurotrone memory embedding provider plugin for Voyage AI.

Install from Aurotrone:

```bash
aurotrone plugins install @aurotrone/voyage-provider
aurotrone gateway restart
```

Set `VOYAGE_API_KEY`, then configure memory search with `provider: "voyage"`.
For models that support [custom vector sizes](https://docs.voyageai.com/reference/embeddings-api),
set `memory.search.outputDimensionality` once for queries, indexing and
batch jobs. For example, `voyage-4-large` supports 512 dimensions. Omit the
setting to use the model default. After changing or removing it, rebuild
the index with `aurotrone memory index --force --agent <id>`.

See <https://docs.aurotrone.ai/reference/memory-config> for setup and
configuration.
