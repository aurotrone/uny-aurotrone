# Hermes Migration

Import supported Hermes model configuration, workspace memory, skills, and MCP
servers into Aurotrone. The provider can also import supported credentials with
your consent. Unsupported state is reported for manual review.

## Get started

Preview the import:

```bash
aurotrone migrate hermes --dry-run
```

Discovery follows your Hermes home and active profile; use `--from <path>` to
select another source. Review the plan, then run
`aurotrone migrate apply hermes` and follow the prompts. Apply backs up existing
Aurotrone state before making changes.

Hermes plugins, sessions, and scheduled jobs are not activated automatically.
Credential import has a separate consent step.

See [Migrating from Hermes](https://docs.aurotrone.ai/install/migrating-hermes) for
coverage, conflicts, and credential handling.
