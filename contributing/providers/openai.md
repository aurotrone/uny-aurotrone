# OpenAI realtime live tests

User-facing setup lives at https://docs.aurotrone.ai/providers/openai/voice-and-speech.

Exercise the Platform direct path and the separate GA browser OAuth path with
the opt-in live tests. The account-issued realtime model is read from
`talk.realtime.model`; missing credentials or model config produce sanitized
skips, and the tests never print either value:

```bash
AUROTRONE_LIVE_TEST=1 AUROTRONE_LIVE_GPT_LIVE=1 node --import tsx scripts/test-live.mts -- extensions/openai/realtime-quicksilver.live.test.ts
AUROTRONE_LIVE_TEST=1 AUROTRONE_LIVE_GPT_LIVE=1 node --import tsx scripts/test-live.mts -- extensions/openai/realtime-quicksilver-gateway-bridge.live.test.ts
```

Realtime Talk smoke test:

```bash
OPENAI_API_KEY=... GEMINI_API_KEY=... node --import tsx scripts/dev/realtime-talk-live-smoke.ts
```

The OpenAI legs verify the backend WebSocket bridge, a synthesized PCM24
speech-to-response audio roundtrip, and the browser WebRTC SDP exchange without
logging secrets. Pass `--openai-only` to run those legs without Google
credentials. Use `--openai-audio-cycles 3` for a short repeated connect,
talkback, and close soak.
