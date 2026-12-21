# UNY

UNY is the next phase of Aurotrone: a small, self-hostable agent core with the
parts that make an agent trustworthy. Everything is plain Python 3.10+, stdlib
only, state in JSON files, restart-safe.

## Modules (v0.2.0)

| Module | What it does | v0.2 additions |
|---|---|---|
| `uny/ledger.py` | Durable task ledger across restarts | origin (user vs agent), `waiting_on`, `goal_id`, real `status_line`, duplicate detection (`similar`), `overdue` / `due_within`, counts + export |
| `uny/schedules.py` | Background jobs with retry | `duty_state` (dated facts each run must read), pause/resume/update/cancel, listing incl. paused + stood-down, stand-down after max attempts |
| `uny/gates.py` | Approval gates for risky work | persistence across restarts, persisted + revocable standing allowlist, `auto_approve_under` threshold, `spend_remaining` on the daily cap |
| `uny/memory.py` | Keyword-recall fact store | importance ranking, private/public scope, `correct()` retires the old fact, TTL purge, stats |
| `uny/connectors.py` | Tool registry the core never imports directly | required-field schema validation, bounded retry with backoff, enable/disable |
| `uny/voice.py` | Pluggable TTS + call briefs | call lifecycle (draft/dialing/connected/ended/failed), transcript capture, persisted call history, withhold-user-name flag |
| `uny/audit.py` | Hash-chained append-only log | filter by action, full export, stats; `verify()` still detects tampering |
| `uny/agent.py` | One small surface wiring it all | `file_task` with near-duplicate flags, `complete_task(evidence)`, schedule↔task linkage, `status()` overview |
| `uny/cli.py` | Command line (new) | `uny status / task / sched / ask / approve / deny / remember / audit verify` |

## Run it

```bash
python3 -m pytest tests/          # 30 tests
python3 -m uny.cli --workdir . status
python3 -m uny.cli task add "publish npm package proxyline"
python3 -m uny.cli ask publish_package name=proxyline
python3 -m uny.cli approve <request_id>
python3 -m uny.cli audit verify
```

## Changelog

- v0.1 (9f3dd4272): 7 core modules, 11 tests, first lightning studio run.
- v0.2: persistence hardening (gates, schedules, calls), duty_state, pause/resume,
  auto-approve threshold, duplicate detection, schema validation + retries in
  connectors, corrections in memory, call lifecycle in voice, CLI.
