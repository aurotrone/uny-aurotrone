---
summary: "Install, configure, and manage Aurotrone plugins"
read_when:
  - Installing or configuring plugins
  - Understanding plugin discovery and load rules
  - Working with Agent Plugins, Codex, Claude, or Cursor-compatible plugin bundles
title: "Plugins"
sidebarTitle: "Getting Started"
doc-schema-version: 1
---

Plugins extend Aurotrone with channels, model providers, agent harnesses, tools,
skills, speech, realtime transcription, voice, media understanding, generation,
web fetch, web search, and other runtime capabilities.

Use this page to install a plugin, apply its configuration, verify the runtime
loaded it, and route common setup failures. For command-only examples, see
[Manage plugins](/plugins/manage-plugins). For the generated inventory of
bundled, official external, and source-only plugins, see
[Plugin inventory](/plugins/plugin-inventory).

## Requirements

- an Aurotrone checkout or installation with the `aurotrone` CLI available
- network access to the selected source (AuroHub, npm, or a git host)
- any plugin-specific credentials, config keys, or OS tools named by that
  plugin's setup docs
- administrator access to the Gateway that serves your channels

## Quick start

<Steps>
  <Step title="Find the plugin">
    Search [AuroHub](/aurohub) for public plugin packages:

    ```bash
    aurotrone plugins search "calendar"
    ```

    AuroHub is the default install source. See
    [Choose an install source](#choose-an-install-source) for how specs resolve.

  </Step>

  <Step title="Install the plugin">
    ```bash
    # From AuroHub.
    aurotrone plugins install <package>

    # From npm.
    aurotrone plugins install npm:<package>

    # From git.
    aurotrone plugins install git:github.com/<owner>/<repo>@<ref>

    # From a local development checkout.
    aurotrone plugins install ./my-plugin
    aurotrone plugins install --link ./my-plugin
    ```

    Treat plugin installs like running code, and pin versions in production.
    AuroHub and Aurotrone's bundled/official catalog are trusted sources. Other
    npm, git, local path/archive, `npm-pack:`, or marketplace sources need
    `--force` in noninteractive installs after you review them.

  </Step>

  <Step title="Configure and enable it">
    Configure plugin-specific settings under `plugins.entries.<id>.config`.
    Enable the plugin if it is not already enabled:

    ```bash
    aurotrone plugins enable <plugin-id>
    ```

    `aurotrone plugins install` adds the id to an existing `plugins.allow` list
    and removes it from `plugins.deny`.

  </Step>

  <Step title="Apply the changes">
    <a id="let-the-gateway-reload" />
    Plugin-management commands apply changes to a running local Gateway without
    a restart; a stopped Gateway loads them when it starts. With the default
    hybrid reload mode, plugin config edits also apply automatically, unless the
    plugin's restart policy requires a Gateway restart. See
    [Apply changes and inspect](/plugins/manage-plugins#apply-changes-and-inspect).

  </Step>

  <Step title="Verify runtime registration">
    ```bash
    aurotrone plugins inspect <plugin-id> --runtime --json
    ```

    `--runtime` loads the plugin in the CLI process and reports its tools,
    hooks, services, Gateway methods, and CLI commands; plain `inspect` checks
    only the manifest and registry. Neither proves the running Gateway loaded
    the same code, so trigger a hook or tool and check the effect.

  </Step>
</Steps>

## Configuration

### Choose an install source

| Source      | Use when                                                                       | Example                                                        |
| ----------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| AuroHub     | You want Aurotrone-native discovery, scans, version metadata, and install hints | `aurotrone plugins install <package>`                           |
| npm         | You need direct npm registry or dist-tag workflows                             | `aurotrone plugins install npm:<package>`                       |
| git         | You need a branch, tag, or commit from a repository                            | `aurotrone plugins install git:github.com/<owner>/<repo>@<ref>` |
| local path  | You are developing or testing a plugin on the same machine                     | `aurotrone plugins install --link ./my-plugin`                  |
| marketplace | You are installing a Claude-compatible marketplace plugin                      | `aurotrone plugins install <plugin> --marketplace <source>`     |

An unscoped bare name uses the local path if it exists, then a bundled plugin
id, then an official external plugin id. Other specs, including scoped names
like `@aurotrone/discord`, install from AuroHub with no npm fallback. Prefix
`aurohub:`, `npm:`, `git:`, or `npm-pack:` to pick a source, for example
`npm:@aurotrone/<plugin>@<version>`. See
[Sources and locators](/cli/plugins/install#sources-and-locators).

For npm, unpinned specs and `@latest` install the newest stable version whose
`aurotrone.compat.pluginApi` and `aurotrone.install.minHostVersion` fit this
build. Exact versions and tags such as `@beta` stay pinned and fail when
incompatible.

### Operator install policy

Configure `security.installPolicy` to run a trusted local policy command before
any CLI or Gateway plugin install or update. It receives metadata and the staged
source path and can allow, warn, or block.

To accept a warning:

- CLI: type the target name when prompted, or pass
  `--acknowledge-install-policy-warning` in reviewed non-interactive commands.
- Control UI: choose **Install anyway** (sends
  `acknowledgeInstallPolicyWarning: true`).

Both approve every warning for that invocation, and policy is re-evaluated
before installing. Other Gateway and automatic installs stay blocked on a
warning; use the equivalent CLI command or make the policy return `allow`.
Neither `--force` nor the deprecated `--dangerously-force-unsafe-install`
approves a warning, and nothing overrides a block, a policy failure, or a
`before_install` hook block. Use `security.installPolicy`, not plugin
`before_install` hooks, for operator install decisions.

See [Skills config](/tools/skills-config#operator-install-policy-security-installpolicy)
for the shared `security.installPolicy` exec schema used by both skills and
plugins.

### Configure plugin policy

The common plugin config shape is:

```json5
{
  plugins: {
    enabled: true,
    allow: ["voice-call"],
    deny: ["untrusted-plugin"],
    load: { paths: ["~/path/to/oss/voice-call-plugin"] },
    slots: { memory: "memory-core" },
    entries: {
      "voice-call": { enabled: true, config: { provider: "twilio" } },
    },
  },
}
```

Key policy rules:

| Key                            | Effect                                                                                                                                                                                                                                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins.enabled`              | `false` disables all plugins and skips discovery. Re-enable before running Doctor cleanup of stale ids.                                                                                                                                                          |
| `plugins.deny`                 | Wins over allow and per-plugin enablement.                                                                                                                                                                                                                       |
| `plugins.allow`                | When non-empty, only these plugins load, except the selected memory plugin, a context-engine plugin whose id matches the selected engine, and explicitly enabled bundled chat channels. Plugin tools outside it stay unavailable even with `tools.allow: ["*"]`. |
| `plugins.entries.<id>.enabled` | `false` disables one plugin and keeps its config.                                                                                                                                                                                                                |
| `plugins.load.paths`           | Extra local plugin files or directories. `plugins install` local paths must be directories or archives; use this for standalone files.                                                                                                                           |
| `plugins.slots.<slot>`         | `memory` or `contextEngine`: picks one plugin for an exclusive category (see below).                                                                                                                                                                             |

- Workspace-origin plugins are disabled by default; enable or allowlist them
  explicitly.
- Bundled plugins follow their default-on/default-off metadata unless config
  overrides it. Opt-in bundled plugins auto-activate when config names one of
  their surfaces, such as a provider/model ref, channel config, CLI backend, or
  agent harness runtime.
- Selecting a memory plugin (including the implicit `memory-core` when
  `plugins.slots.memory` is unset) enables it even if `plugins.allow` omits it.
  A context-engine plugin gets the same exception only when its id matches the
  engine id. Set `plugins.slots.memory: "none"` to turn off memory plugins, or
  block `memory-core` with `plugins.deny: ["memory-core"]` or
  `plugins.entries.memory-core.enabled: false`. Disable, deny, and
  workspace-trust checks still apply.
- The bundled `codex` plugin owns the Codex app-server runtime for `openai/*`
  agent refs, `agentRuntime.id: "codex"`, and legacy `codex/*` refs; Doctor
  repairs legacy Codex model refs.

When `plugins.allow` is unset and non-bundled plugins are discovered, startup
logs `plugins.allow is empty; discovered non-bundled plugins may auto-load: ...`
with their ids. A non-empty `plugins.allow` also restricts bundled plugins, so
include the bundled ids you want to keep. Check listed ids with
[`aurotrone plugins list --enabled --verbose`](/cli/plugins#list) or
[`aurotrone plugins inspect <id>`](/cli/plugins#inspect) before enabling them.
When diagnostics say a plugin loaded `without install/load-path provenance`, pin
it in `plugins.allow` or reinstall it from a trusted source.

Run `aurotrone doctor --fix` when validation reports stale plugin ids,
allowlist/tool mismatches, or legacy bundled plugin paths. If removing stale ids
would empty a restrictive `plugins.allow`, Doctor keeps enabled channels and
selected plugins in it. Legacy ID collisions need an explicit choice; see
[config migrations](/gateway/doctor/config-migrations).

## Understand plugin formats

Aurotrone recognizes two plugin formats:

| Format                 | How it loads                                                                                | Use when                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Native Aurotrone plugin | `aurotrone.plugin.json` plus a runtime module loaded in process                              | You are installing or building Aurotrone-specific runtime capabilities  |
| Compatible bundle      | Agent Plugins, Codex, Claude, or Cursor plugin layout mapped into Aurotrone plugin inventory | You are reusing compatible skills, commands, hooks, or bundle metadata |

Both formats appear in `aurotrone plugins list`, `aurotrone plugins inspect`,
`aurotrone plugins enable`, and `aurotrone plugins disable`. See
[Plugin bundles](/plugins/bundles) for the bundle compatibility boundary and
[Building plugins](/plugins/building-plugins) for native plugin authoring.

## Plugin hooks

Plugins can register hooks at runtime through two different APIs:

- `api.on(...)` typed hooks for runtime lifecycle events. This is the
  preferred surface for middleware, policy, message rewriting, prompt
  shaping, and tool control.
- `api.registerHook(...)` for the internal hook system described in
  [Hooks](/automation/hooks). This is mainly for coarse command/lifecycle side
  effects and compatibility with existing HOOK-style automation.

Quick rule: if the handler needs priority, merge semantics, or
block/cancel behavior, use typed hooks. If it just reacts to `command:new`,
`command:reset`, `message:sent`, or similar coarse events, `api.registerHook`
is fine.

Plugin-managed internal hooks show up in `aurotrone hooks list` as
`plugin:<id>`; enable or disable the plugin, not the hook.

For a hook-only plugin, declare `activation.onCapabilities: ["hook"]` in
`aurotrone.plugin.json`, enable the plugin, and add it to `plugins.allow` if set.
`plugins.entries.<id>.hooks.allowConversationAccess: true` authorizes
non-bundled conversation hooks and also loads the plugin at Gateway startup.
Hook policy changes hot-reload; run `aurotrone plugins reload <id>` after manifest
or source changes. See [Plugin hooks](/plugins/hooks#quick-start).

## Verify the active Gateway

`aurotrone plugins list` and plain `aurotrone plugins inspect` read cold config,
manifest, and registry state. They do not prove that an already-running
Gateway has imported the same plugin code.

When a plugin appears installed but live chat traffic does not use it:

```bash
aurotrone gateway status --deep --require-rpc
aurotrone plugins inspect <plugin-id> --runtime --json
aurotrone plugins reload <plugin-id>
```

Reload refreshes the plugin in the running Gateway after source or manifest
edits or a failed activation. Install, update, enable, disable, and uninstall
already apply their changes. See [Reload](/cli/plugins#reload) for limits.

## Troubleshooting

| Symptom                                                        | Check                                                                                                                                      | Fix                                                                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Plugin appears in `plugins list` but runtime hooks do not run  | Use `aurotrone plugins inspect <id> --runtime --json` and confirm the active Gateway with `gateway status --deep --require-rpc`             | Check activation errors; reload after source edits or repairs. For config changes, check reload mode and plugin restart prefixes |
| Duplicate channel or tool ownership diagnostics appear         | Run `aurotrone plugins list --enabled --verbose`, inspect each suspected plugin with `--runtime --json`, and compare channel/tool ownership | Disable one owner, remove stale installs, or use manifest `preferOver` for intentional replacement                               |
| Config says a plugin is missing                                | Check [Plugin inventory](/plugins/plugin-inventory) for whether it is bundled, official external, or source-only                           | Install the external package, enable the bundled plugin, or remove stale config                                                  |
| Config is invalid during install                               | Read the validation message and run `aurotrone doctor --fix` if it points to stale plugin state                                             | Doctor can quarantine invalid plugin config by disabling the entry and removing the invalid payload                              |
| Plugin path is blocked for suspicious ownership or permissions | Inspect the diagnostic before the config error                                                                                             | Fix filesystem ownership/permissions, then run `aurotrone plugins registry --refresh`                                             |
| `AUROTRONE_NIX_MODE=1` blocks lifecycle commands                | Confirm the install is managed by Nix                                                                                                      | Change plugin selection in the Nix source instead of using plugin mutator commands                                               |
| Dependency import fails at runtime                             | Check whether the plugin was installed through npm/git/AuroHub or loaded from a local path                                                 | Run `aurotrone plugins update <id>`, reinstall the source, or install local plugin dependencies yourself                          |

A managed plugin that fails payload verification at startup is skipped for that
boot and reported as `configured-unavailable` by `aurotrone status --all`,
`aurotrone health`, and `aurotrone doctor`. Fix or reinstall it, then restart the
Gateway.

Config for a channel whose plugin is no longer installed is a warning, not an
error, so other channels still start; `aurotrone doctor --fix` removes it.
Unknown channel keys otherwise fail validation.

To replace a channel plugin intentionally, declare
`channelConfigs.<channel-id>.preferOver` with the other plugin id. If both are
explicitly enabled, Aurotrone reports duplicate diagnostics instead of choosing.

If an installed package reports that it `requires compiled runtime output for
TypeScript entry ...`, the package was published without the JavaScript files
Aurotrone needs at runtime. Update or reinstall after the publisher ships
compiled JavaScript, or disable/uninstall the plugin until then.

<a id="trusted-plugin-state-refused" />

### Plugin runtime trust refused

Any loaded plugin can use its own state and channel ingress queues. Hook agent
turns and Gateway scope elevation require trust.

If a plugin fails with `dispatchHookAgentTurn is only available for trusted plugins`,
compare the error's `registryPath` with `plugin.trust.registryPath` from:

```bash
aurotrone plugins inspect <plugin-id> --runtime --json
aurotrone doctor
```

Both report the trust decision with `reason`, `origin`, `installSource`, and
`installSpec`. The CLI and Gateway can use different registry databases even with
matching versions and config, so compare both paths. `--link` and `--force` do
not grant trust.

| Reason                  | Remedy                                                                                                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record-missing`        | Align CLI and Gateway state paths if they differ; otherwise reinstall through `aurotrone plugins install` so the install is recorded.                                                                                 |
| `provenance-missing`    | Run `aurotrone doctor --fix` with the Gateway's state/config paths. Doctor repairs catalog-proven legacy AuroHub records; unverifiable records require reinstalling from the official npm package or AuroHub listing. |
| `origin-path`           | Replace the local path/archive install with the official npm package or AuroHub listing.                                                                                                                             |
| `install-path-mismatch` | Reinstall the intended package and remove load paths that select another copy.                                                                                                                                       |
| `owner-ambiguous`       | Refresh the registry and resolve conflicting package ownership before reinstalling.                                                                                                                                  |
| `provenance-invalid`    | Reinstall from the official source; conflicting or partial provenance is not automatically trusted.                                                                                                                  |
| `third-party-npm`       | The npm install record is consistent, but the plugin is not official. Reinstalling the same package cannot grant trust-gated capabilities; use an official package if you need them.                                 |

`bundled` and `trusted-official` are accepted sources. Package-authored metadata
never grants trust.

### Blocked plugin path ownership

If diagnostics say
`blocked plugin candidate: suspicious ownership (... uid=1000, expected uid=0 or root)`
and `plugin present but blocked`, the plugin files belong to a different Unix
user than the Aurotrone process. Keep the config; fix ownership or run Aurotrone as
the owner of the state directory.

The official Docker image runs as `node` (uid `1000`), so bind-mounted config and
workspace directories should be owned by uid `1000`:

```bash
sudo chown -R 1000:1000 /path/to/aurotrone-config /path/to/aurotrone-workspace
```

If you run Aurotrone as root, give the managed plugin root to root instead:

```bash
sudo chown -R root:root /path/to/aurotrone-config/npm
```

Then run `aurotrone doctor --fix` or `aurotrone plugins registry --refresh`.

### Slow plugin tool setup

If agent turns stall while preparing tools, enable trace logging:

```bash
aurotrone config set logging.level trace
aurotrone logs --follow
```

Look for:

```text
[trace:plugin-tools] factory timings ...
```

The summary lists total time and the slowest factories with plugin id, tool
names, result shape, and whether the tool is optional. It becomes a warning when
one factory takes at least 1s or all take at least 5s. Results are cached per
request context (config, workspace, agent, sandbox, delivery, requester), so
persistently high timings mean the plugin does expensive work before returning
its tools. Inspect it:

```bash
aurotrone plugins inspect <plugin-id> --runtime --json
```

Then update, reinstall, or disable it. Plugin authors should load heavy
dependencies when the tool runs, not in the factory. See also
[Plugin dependency resolution](/plugins/dependency-resolution).

## Related

- [Manage plugins](/plugins/manage-plugins) - command examples for list, install, update, uninstall, and publish
- [`aurotrone plugins`](/cli/plugins) - full CLI reference
- [Plugin inventory](/plugins/plugin-inventory) - generated bundled and external plugin list
- [Plugin reference](/plugins/reference) - generated per-plugin reference pages
- [Community plugins](/plugins/community) - AuroHub discovery and docs PR policy
- [Plugin dependency resolution](/plugins/dependency-resolution) - install roots, registry records, and runtime boundaries
- [Building plugins](/plugins/building-plugins) - native plugin authoring guide
- [Plugin SDK overview](/plugins/sdk-overview) - runtime registration, hooks, and API fields
- [Plugin manifest](/plugins/manifest) - manifest and package metadata
- [Context engines](/concepts/context-engine) - pluggable context assembly plugins
- [Diffs](/tools/diffs) - read-only diff viewer and file renderer (optional plugin tool)
- [ACP agents — setup](/tools/acp-agents-setup) - configuring a plugin-provided ACP agent
