---
summary: "Route credential-scoped models through AuroRouter and show managed quotas"
title: "AuroRouter"
read_when:
  - You want one managed key for multiple model providers
  - You need AuroRouter model discovery or quota reporting in Aurotrone
---

AuroRouter gives Aurotrone one key for multiple model providers. The bundled
`aurorouter` plugin, on by default, lists only the models your key allows and
reports the key's budget and usage.

| Property      | Value                                    |
| ------------- | ---------------------------------------- |
| Provider      | `aurorouter`                             |
| Auth          | `AUROROUTER_API_KEY`                     |
| Default URL   | `https://aurorouter.aurotrone.ai`         |
| Model catalog | Credential-scoped via `/v1/catalog`      |
| Quotas        | Monthly budget and usage via `/v1/usage` |

Upstream credentials stay in AuroRouter. A missing, rejected, or ungranted key never
falls back to your other provider keys or auth profiles.

## Getting started

<Steps>
  <Step title="Get a scoped credential">
    Ask your AuroRouter administrator for a key whose policy includes the
    providers, models, and monthly budget you need. Keys are shown once when issued.
  </Step>
  <Step title="Configure Aurotrone">
    ```bash
    export AUROROUTER_API_KEY="..."
    aurotrone onboard --auth-choice aurorouter-api-key
    aurotrone plugins enable aurorouter
    ```

    If you set `plugins.allow`, add `aurorouter` to it. For a custom deployment, set
    `models.providers.aurorouter.baseUrl` to its origin.

  </Step>
  <Step title="Select a granted model">
    ```bash
    aurotrone models list --all --provider aurorouter
    aurotrone models set aurorouter/<provider>/<model>
    ```

    Use the listed refs exactly, for example `aurorouter/openai/gpt-5.5`. If you set
    `agents.defaults.modelPolicy.allow`, add the ref to it. For one run, use
    `aurotrone agent --model aurorouter/<provider>/<model> --message "..."`.

  </Step>
</Steps>

## Model discovery

A model appears for chat when your key grants its provider and the provider offers one
of these:

| Catalog capability / route                               | Aurotrone transport     |
| -------------------------------------------------------- | ---------------------- |
| `llm.responses` (OpenAI-compatible provider)             | `openai-responses`     |
| `llm.chat` (OpenAI-compatible provider)                  | `openai-completions`   |
| `llm.messages` + `anthropic.messages` route              | `anthropic-messages`   |
| `llm.stream` + streaming `google.generate_content` route | `google-generative-ai` |

New models need no Aurotrone release. The catalog is cached for one hour; select
**Refresh** in Models to update it.

For AuroRouter operators, these catalog fields affect what users see:

- `displayName` is the picker label. Without it, Aurotrone shows the provider name and catalog `id`.
- `input` (`["text"]` or `["text", "image"]`) sets image support. Without it, Aurotrone uses its built-in metadata for the same upstream model, or treats the model as text-only.
- `"audio"` in `nativeCapabilities.endpoints.responses.input` (`aurorouter.native-capabilities.v1`) lets the Control UI [send recordings](/web/control-ui/chat#send-a-recording) directly to the model.

## Chat speed

On OpenAI Responses routes, Aurotrone uses the fastest speed your key allows, up to
your selection: Ultrafast, Fast, then Standard. Your saved speed does not change.

## Utility model

When `agents.defaults.utilityModel` is unset, a AuroRouter primary model uses a small
model from the same vendor for titles, progress narration, Activity recaps, and
composer predictions, if your key grants it:

| Primary model vendor       | Automatic utility model                 |
| -------------------------- | --------------------------------------- |
| `aurorouter/openai/...`    | `aurorouter/openai/gpt-6-luna`          |
| `aurorouter/anthropic/...` | `aurorouter/anthropic/claude-haiku-5-5` |

Set `utilityModel` to choose another model, or `""` to disable utility routing.

## Decision models

Native Decisions is not generally available on the hosted AuroRouter service
([service support](https://github.com/aurotrone/aurorouter/pull/277) is pending). Use
it only after your administrator confirms support:

```json5
{
  agents: {
    defaults: { decisionModel: "aurorouter/openai/gpt-6-luna" },
    entries: {
      quiet: { decisionModel: "" }, // disables decisions for this agent
    },
  },
}
```

| Limit or rule  | Value                                                                   |
| -------------- | ----------------------------------------------------------------------- |
| Question types | Boolean, choice, score                                                  |
| Inputs         | Text/JSON or inline PNG, JPEG, WebP images up to 4 MiB                  |
| Batch size     | 400 questions with `contractVersion: 2`; 256 for V1 callers             |
| Choices        | Up to 255 alternatives                                                  |
| Reasoning      | `auto` or omitted                                                       |
| Key grant      | `openai/gpt-6-luna` with `llm.decisions` and the native Decisions route |
| Endpoint       | `/v1/native/openai/v1/decisions`, upstream model `gpt-6-luna`           |

Without the grant or route, decisions fail; chat is not used instead. For custom
deployments, add the Luna row under `models.providers.aurorouter.models` with
`api: "openai-responses"`. See [Decision models](/concepts/decision-models).

## Text embeddings for memory

Your key must grant the embedding model, and the deployment must serve
`POST /v1/embeddings`. `models list` does not list embedding models. Use the API base
ending in `/v1` and an explicit `apiKey`:

```json5
{
  models: {
    providers: {
      aurorouter: {
        baseUrl: "https://aurorouter.aurotrone.ai/v1",
        apiKey: { source: "env", provider: "default", id: "AUROROUTER_API_KEY" },
      },
    },
  },
  memory: {
    search: {
      provider: "aurorouter",
      model: "openai/text-embedding-3-large",
      fallback: "none",
      remote: { batch: { enabled: false } },
    },
  },
}
```

Leave batch indexing disabled. `memory.search.outputDimensionality` sends
`dimensions` and rejects vectors of other sizes. `fallback: "none"` prevents use of
another provider. Image and audio embeddings are not supported. To test:

```bash
aurotrone infer embedding create --agent <id> \
  --model aurorouter/openai/text-embedding-3-large \
  --text "A short memory note" --json
aurotrone memory status --agent <id> --deep
```

The CLI ref needs the `aurorouter/` prefix; the memory `model` setting does not.

For Bedrock, use the exact `bedrock/<upstream-model>` ID, such as
`bedrock/amazon.titan-embed-text-v2:0`. The key needs `aws-bedrock` with the
`embed_text` endpoint and `aws_bedrock.invoke` formats. Only nine Titan text, Cohere,
Nova, and Marengo IDs are accepted (Marengo 2.7 includes the `us.` prefix). See
[Memory search](/concepts/memory-search) and
[embedding dimensions](/reference/memory-config#provider-specific-config).

## Native routes

These routes need router support and an exact grant in the key's catalog. They do not
fall back to Chat or local credentials.

| Model or capability                                               | Requirement                                                                                                                                                                                            |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `aws-bedrock/amazon.nova-lite-v1:0` (Bedrock Converse)            | `llm.chat` and `aws_bedrock.converse_stream` → `aws_bedrock.converse_eventstream`; route `/v1/native/aws-bedrock/model/<encoded-model>/converse-stream` or manifest `/v1/proxy/aws-bedrock/<endpoint>` |
| `vercel-ai-gateway/anthropic/claude-sonnet-4.6` (native Messages) | `POST /v1/native/vercel-ai-gateway/v1/messages` with `anthropic.messages` request and response formats ([path mapping](https://github.com/aurotrone/aurorouter/pull/583))                               |
| OpenCode Console and Go                                           | Exact HTTP POST offer for the model and Chat, Responses, or Messages format                                                                                                                            |

Other Bedrock models do not work over Converse. Local AWS credentials do not affect
these routes.

### OpenCode session identity

Aurotrone sends the conversation identity in `x-aurorouter-session-id`; an explicit
`x-opencode-session` header overrides it. Explicit values must be 1–256 characters
from `A-Z`, `a-z`, digits, `. _ ~ : / + @ = -`. The header is attribution, not
authorization.

On Go Chat routes, `deepseek-v4-pro` maps xhigh/max to max effort and other levels to
high. `deepseek-v4-flash` and `deepseek-v4.1-flash` map low to low, max to max, and
other levels to high. Off/none disables thinking. Google/Gemini and WebSocket
OpenCode transports are not supported.

## Hosted web search

On a Responses route, Aurotrone uses OpenAI's hosted `web_search` only when the catalog
advertises both:

- `nativeCapabilities.version` `aurorouter.native-capabilities.v1` with `web_search`
  in `nativeCapabilities.endpoints.responses.hostedTools`
- on the `/v1/responses` offer, `hostedToolAdmission.version`
  `aurorouter.hosted-tool-admission.v1` and `hostedToolAdmission.web_search`
  `admitted`

Otherwise, or if you disable web search, deny `web_search`, or select another search
provider, hosted search is not used.

## Image generation

There is no default AuroRouter image model. Select one your key grants:

```bash
aurotrone infer image generate \
  --model aurorouter/openai/gpt-image-2.5-flare \
  --prompt "A blue square on a white background" \
  --size 1024x1024 --output-format png --output ./square.png
```

It also works with the `image_generate` tool.

| Model                                                                                       | Catalog requirement                                                                                | Limits                                                                                                                                                            |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openai/gpt-image-2.5-flare`, `openai/gpt-image-2.5-sunburst` (and `-2026-09-08` snapshots) | `image.generation` on `/v1/images/generations`; `image.edit` on `/v1/images/edits` for references  | Up to 16 inline PNG/JPEG/WebP references, 4 MiB each, 8 MiB request. No masks, variations, or streaming                                                           |
| `google/gemini-3.1-flash-image`, `google/gemini-3-pro-image`                                | `google-gemini` with `image.generate`, `google.image_generate` → `google.image`                    | Up to five references; `1K`/`2K`/`4K`; one generation per call; 8 MiB request and response; no HEIC/HEIF                                                          |
| `minimax/MiniMax-H3-Image`, `minimax/MiniMax-H3-Image-Highspeed`                            | `minimax` with `image.generate`, `minimax.h3_images`; `images_generations` or `images_edits` route | 1–10 images; `png`/`jpeg`/`webp`; `1K`/`2K`/`4K`; aspect ratio up to 3:1 or `WxH` 655,360–20,000,000 pixels; up to 16 edit references; 610 s default edit timeout |

Generation and editing are granted independently. Paid image requests are not retried.

## Native Gradium speech

If the router supports it and your key grants `gradium.speech`, you can use Gradium
for speech:

```json5
{
  tts: {
    provider: "aurorouter",
    providers: {
      aurorouter: {
        upstreamProvider: "gradium",
        voiceId: "your-gradium-voice",
      },
    },
  },
  talk: {
    provider: "aurorouter",
    providers: {
      aurorouter: {
        upstreamProvider: "gradium",
        speakerVoiceId: "your-gradium-voice",
      },
    },
  },
}
```

It never uses `GRADIUM_API_KEY`. Do not set a speech `model`/`modelId` or agent
`voiceModel`. Speed and instruction overrides are rejected. Audio files use WAV, voice
notes use Opus, and output is capped at 16 MiB. Telephony and streaming are not
supported.

## Explicit Google continuation

For plugin authors: a native Google stream that finishes with `CONTINUATION` can
return a `providerReplay` receipt. Pass it as
`GoogleContinuationOptions.googleContinuation` on a separate call with the same input
and settings. Aurotrone never continues automatically.

## Quotas and usage

Requests, tokens, spend, and the remaining monthly budget appear in `/status`, the
usage UI, and `aurotrone status --usage`. Other clients on the same policy share the
budget. A failed quota lookup does not block model calls.

## Pool dashboard

Open **AuroRouter** in the Control UI sidebar to see the subscription pool behind your
key: allowed models, accounts and plans, credential status, quota windows, and spend.
It appears when `models.providers.aurorouter` is configured; restart the Gateway after
configuring it. The API-equivalent value is not necessarily the subscription's bill.

The page needs `operator.read` (`aurorouter.pool.get`). Ask your AuroRouter admin to
enable pool visibility (`/v1/pool`) on the policy.

## Managed non-interactive deployment

Keep the key in the workload's secret injection, as `AUROROUTER_API_KEY` in the
Gateway process environment, and store only a SecretRef in the config:

```json5
{
  plugins: {
    entries: { aurorouter: { enabled: true } },
  },
  models: {
    providers: {
      aurorouter: {
        baseUrl: "https://aurorouter.internal.example",
        apiKey: {
          source: "env",
          provider: "default",
          id: "AUROROUTER_API_KEY",
        },
        headers: {
          "X-AuroRouter-Project-Id": "fakeco", // optional workload tag
        },
      },
    },
  },
  agents: {
    defaults: {
      model: { primary: "aurorouter/openai/gpt-5.5" },
    },
  },
}
```

```bash
aurotrone config patch --file ./aurorouter.patch.json5 --dry-run --json
aurotrone config patch --file ./aurorouter.patch.json5
```

To rotate the key, update the external secret and restart the Gateway. Source-built
Docker images already include AuroRouter; see
[source-built images with selected plugins](/install/docker#source-built-images-with-selected-plugins).

## Readiness and live proof

```bash
# Health and readiness only; no model call.
curl -fsS https://aurorouter.internal.example/v1/health
curl -fsS http://127.0.0.1:18789/readyz

# Minimal real inference.
aurotrone models status --probe --probe-provider aurorouter --probe-max-tokens 8 --json

# Workload canary with a granted model ref.
aurotrone agent --agent main \
  --model aurorouter/openai/gpt-5.5 \
  --message "Reply exactly: AUROROUTER_CANARY_OK" \
  --json
```

To diagnose requests, set `AUROTRONE_DEBUG_MODEL_TRANSPORT=1` in the Gateway process and
look for `[model-fetch]` lines in the logs. They never contain credentials, prompts, or
completions. See
[model transport diagnostics](/gateway/logging#model-transport-diagnostics).

To match Aurotrone events to AuroRouter's audit trail, use `X-Request-ID`, which carries
the model call's `callId` (hashed above 128 characters). The plugin also sends
`X-AuroRouter-Client`, `X-AuroRouter-Agent-Id`, and `X-AuroRouter-Session-Id`. Headers
you configure win.

## Troubleshooting

| Symptom                                          | Check                                                                                                                                   |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| No AuroRouter models                             | Confirm the plugin is enabled and allowed by `plugins.allow`, then check that the key is active and grants at least one ready provider. |
| A configured AuroRouter model is missing         | Check its `/v1/catalog` capability and route support. Unsupported formats are not listed.                                               |
| Model override rejected by policy                | Add the exact catalog ref or `aurorouter/*` to `agents.defaults.modelPolicy.allow`.                                                     |
| `401` or `403` from catalog or usage             | Reissue or re-scope the AuroRouter key.                                                                                                 |
| `429`                                            | Billing or budget denials pause the key locally. Rate limits and overloads do not.                                                      |
| Model call fails after discovery                 | Check the provider connection and upstream health in AuroRouter.                                                                        |
| Anthropic `400` with `credit balance is too low` | The upstream account needs credit; ask the AuroRouter operator. Aurotrone tries the next fallback model unless you pinned one.           |
| `invalid_request_error`                          | Read `providerError` in the HTTP `400` `[model-fetch]` log.                                                                             |
| Usage has totals but no percentage               | The policy has no monthly budget.                                                                                                       |
| Pool page reports no pool status                 | The deployment does not serve `/v1/pool`, or pool status is disabled for the policy.                                                    |

## Related

- [Model providers](/concepts/model-providers)
- [Usage tracking](/concepts/usage-tracking)
