---
name: diagnose-gateway
description: Diagnose Gateway, config, secrets, channels, and port failures with read-only one-liners.
---

# Diagnose the Gateway

This playbook is read-only: no config writes, no service restarts, no `doctor --fix`, no killing listeners. Never print secret values; report only redacted SecretRef owner state. Every run ends with the observable Prove result or an exact explanation of why it could not be proven.

## Gather

```
aurotrone doctor --lint
aurotrone gateway status --deep
aurotrone config validate
aurotrone channels status
aurotrone models status
aurotrone models auth list --provider <id>
aurotrone channels logs --channel <id>
```

`doctor --lint` is read-only and can exit `1` for findings: read the report and continue the remaining checks. Do not substitute ordinary `doctor` or `doctor --non-interactive`; they can copy legacy config and migrate state without `--fix`.

For recent logs, run `aurotrone logs --limit 100` against the selected Gateway. If unreachable, check its startup log path or `logging.file` override. Default logs live under its state directory. On macOS, `./scripts/aurolog.sh` in a checkout reads unified logs.

Check these signatures without guessing:

- invalid config or schema errors (`config validate` names the exact key and line);
- degraded SecretRef owners — report the owner, never ids or values;
- expired or rejected channel authentication (`channels status` per account);
- provider HTTP 401/403 on model or media requests: the error's `auth source:` line names the credential used, and with the Gateway running `models auth list --provider <id>` notes an environment key hidden by a saved profile. A saved profile wins over the environment variable, so a stale saved key keeps failing after the environment key is changed; route to `add-model-provider` (Replace a key);
- `EADDRINUSE`, a second gateway listener, or service/config port mismatch (`lsof -nP -iTCP:<port> -sTCP:LISTEN`);
- gateway crash loops: read the last startup stack in the gateway log; a schema-valid config rules out schema rejection, not a port, dependency, or runtime failure. Report the first supported cause or the unresolved crash.

Correlate timestamps and identify the first owner-boundary failure.

## Mutate

Nothing. Do not change config, migrate state, or alter services. Diagnostic commands may still produce incidental logs or cache bookkeeping.

## Repair

Translate each finding into the next action, naming the responsible skill when one exists: `configure-channel`, `add-model-provider`, or `cloud-image-bake`. Recommend `aurotrone doctor --fix --non-interactive` only as a separately approved step.

## Prove

Repeat the smallest read-only check that exposes the condition and record its output, for example:

```
aurotrone gateway status --deep
aurotrone channels status --probe
```

If access, logs, or the gateway are unavailable, report that exact blocker rather than declaring a cause.

## Report

Findings in causal order with evidence for each; current gateway/config/SecretRef/channel/port state; one recommended next skill or operator action. State explicitly that no config/service repairs or state migrations were performed.

Further reference: https://docs.aurotrone.ai/gateway/troubleshooting
