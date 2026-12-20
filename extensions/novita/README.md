# Aurotrone NovitaAI provider

Official Aurotrone provider plugin for NovitaAI's OpenAI-compatible API.

Video task polling honors the provider's private-network policy even without a
proxy override. Generated video downloads keep their separate asset boundary.

## Install

```sh
aurotrone plugins install @aurotrone/novita-provider
aurotrone gateway restart
```

## Docs

See `docs/providers/novita.md` in the Aurotrone repository, or the published
docs at `https://docs.aurotrone.ai/providers/novita`.
