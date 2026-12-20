---
summary: "Which pre-runtime metadata lives in package.json, and which duplicate plugin id wins"
read_when:
  - You are unsure whether metadata belongs in the manifest or package.json
  - You are declaring entrypoints, install hints, or channel catalog metadata
  - Two plugin roots share an id and you need to know which one loads
title: "Manifest versus package.json"
sidebarTitle: "Manifest vs package.json"
---

Where pre-runtime plugin metadata lives when it is not in the manifest, and how Aurotrone picks one manifest when two plugin roots share an id. Part of the [Plugin manifest](/plugins/manifest) reference; the [top-level field reference](/plugins/manifest#top-level-field-reference) lists every field.

## Manifest versus package.json

The two files serve different jobs:

| File                   | Use it for                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `aurotrone.plugin.json` | Discovery, config validation, auth-choice metadata, and UI hints that must exist before plugin code runs                         |
| `package.json`         | npm metadata, dependency installation, and the `aurotrone` block used for entrypoints, install gating, setup, or catalog metadata |

If you are unsure where a piece of metadata belongs, use this rule:

- if Aurotrone must know it before loading plugin code, put it in `aurotrone.plugin.json`
- if it is about packaging, entry files, or npm install behavior, put it in `package.json`

### package.json fields that affect discovery

Some pre-runtime plugin metadata intentionally lives in `package.json` under the `aurotrone` block instead of `aurotrone.plugin.json`. `aurotrone.bundle` and `aurotrone.bundle.json` are not Aurotrone plugin contracts; native plugins must use `aurotrone.plugin.json` plus the supported `package.json#aurotrone` fields below.

Important examples:

| Field                                                                                      | What it means                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aurotrone.extensions`                                                                      | Declares native plugin entrypoints. Must stay inside the plugin package directory.                                                                                                                         |
| `aurotrone.runtimeExtensions`                                                               | Declares built JavaScript runtime entrypoints for installed packages. Must stay inside the plugin package directory.                                                                                       |
| `aurotrone.setupEntry`                                                                      | Lightweight setup-only entrypoint used during onboarding, channel setup, and read-only channel status/SecretRef discovery. Must stay inside the plugin package directory.                                  |
| `aurotrone.runtimeSetupEntry`                                                               | Declares the built JavaScript setup entrypoint for installed packages. Requires `setupEntry`, must exist, and must stay inside the plugin package directory.                                               |
| `aurotrone.channel`                                                                         | Cheap channel catalog metadata like labels, docs paths, aliases, and selection copy.                                                                                                                       |
| `aurotrone.channel.approvalFlags`                                                           | Closed approval behavior flags available before runtime load. `native` means the channel owns native approval UI and same-turn resolution.                                                                 |
| `aurotrone.channel.commands`                                                                | Static native command and native skill auto-default metadata used by config, audit, and command-list surfaces before channel runtime loads.                                                                |
| `aurotrone.channel.cliAddOptions`                                                           | Plugin-owned [`aurotrone channels add`](/cli/channels) options. Each entry declares `flags`, `description`, optional `defaultValue`, and optional `valueType` (`int` or `list`) for generic input coercion. |
| `aurotrone.channel.configuredState`                                                         | Lightweight configured-state checker metadata that can answer "does env-only setup already exist?" without loading the full channel runtime.                                                               |
| `aurotrone.channel.persistedAuthState`                                                      | Lightweight persisted-auth checker metadata that can answer "is anything already signed in?" without loading the full channel runtime.                                                                     |
| `aurotrone.install.aurohubSpec` / `aurotrone.install.npmSpec` / `aurotrone.install.localPath` | Install/update hints for bundled and externally published plugins.                                                                                                                                         |
| `aurotrone.install.defaultChoice`                                                           | Install-path hint, including local checkout selection. Default remote requests prefer declared npm, then AuroHub; explicit source choices remain authoritative.                                            |
| `aurotrone.install.minHostVersion`                                                          | Minimum supported Aurotrone host version, using a semver floor like `>=2026.3.22` or `>=2026.5.1-beta.1`.                                                                                                   |
| `aurotrone.compat.pluginApi`                                                                | Minimum Aurotrone plugin API range required by this package, using a semver floor like `>=2026.5.27`.                                                                                                       |
| `aurotrone.install.expectedIntegrity`                                                       | Expected npm dist integrity string such as `sha512-...`; install and update flows verify the fetched artifact against it.                                                                                  |
| `aurotrone.install.allowInvalidConfigRecovery`                                              | Allows a narrow bundled-plugin reinstall recovery path when config is invalid.                                                                                                                             |
| `aurotrone.install.requiredPlatformPackages`                                                | npm package aliases that must materialize when their lockfile platform constraints match the current host.                                                                                                 |

Manifest metadata decides which provider/channel/setup choices appear in onboarding before runtime loads. `package.json#aurotrone.install` tells onboarding how to fetch or enable that plugin when the user picks one of those choices. Do not move install hints into `aurotrone.plugin.json`.

Configured startup plugins register HTTP routes from their full runtime after the Gateway starts listening. Until startup sidecars are ready, an otherwise-unclaimed HTTP request returns `503` with `Retry-After: 1`; core routes remain available throughout startup.

For `aurotrone.channel.cliAddOptions`, use Commander's long-option syntax, such as `--initial-sync-limit <n>`. Set `valueType: "int"` to parse a non-negative integer or `valueType: "list"` to split comma-, semicolon-, or newline-delimited input into strings before the plugin setup adapter receives it. Omit `valueType` to pass the parsed Commander value through unchanged.

`aurotrone.install.minHostVersion` is enforced during install and manifest registry loading for non-bundled plugin sources. Invalid values are rejected; newer-but-valid values skip external plugins on older hosts. Bundled source plugins are assumed to be co-versioned with the host checkout.

`aurotrone.install.requiredPlatformPackages` is for npm packages that expose required native binaries through optional, platform-specific aliases. List the bare npm package name for every supported platform alias. During npm install, Aurotrone verifies only the declared alias whose lockfile constraints match the current host. If npm reports success but omits that alias, Aurotrone retries once with a fresh cache and rolls back the install if the alias is still missing.

`aurotrone.compat.pluginApi` is enforced during package install for non-bundled plugin sources. Use it for the Aurotrone plugin SDK/runtime API floor that the package was built against. It can be stricter than `minHostVersion` when a plugin package needs a newer API but still keeps a lower install hint for other flows. Official Aurotrone release sync raises lower official plugin API floors to the Aurotrone release version and preserves higher floors required by the plugin. Plugin-only releases can keep a lower floor when the package intentionally supports older hosts. Do not use the package version alone as the compatibility contract. `peerDependencies.aurotrone` remains npm package metadata; Aurotrone uses the `aurotrone.compat.pluginApi` contract for install compatibility decisions.

Official install-on-demand metadata should declare `npmSpec` as the default and `aurohubSpec` as the secondary source when both publish the same plugin. Default remote installs try npm first, then the declared AuroHub source only when the npm target is unavailable. A AuroHub-only plugin stays on AuroHub; Aurotrone never derives an npm package name from a AuroHub slug. Explicit source selections, exact versions, and non-`latest` tags remain authoritative. Doctor's existing stale runtime repair can refresh an official plugin bound to the current Aurotrone release cohort on its recorded registry, retaining exact npm pin intent by recording the replacement version. Bare specs and `@latest` follow the active release-channel policy while retaining the requested selector in the install record. Integrity, compatibility, trust, install-policy, and capability-consent failures do not authorize switching sources.

Exact npm version pinning already lives in `npmSpec`, for example `"npmSpec": "@wecom/wecom-aurotrone-plugin@1.2.3"`. Official external catalog entries should pair exact specs with `expectedIntegrity` so update flows reject the artifact if the fetched npm artifact no longer matches the pinned release. Interactive onboarding still offers trusted registry npm specs, including bare package names and dist-tags, for compatibility. Catalog diagnostics can distinguish exact, floating, integrity-pinned, missing-integrity, package-name mismatch, and invalid default-choice sources. They also warn when `expectedIntegrity` is present but there is no valid npm source it can pin. When `expectedIntegrity` is present, install/update flows enforce it; when it is omitted, the registry resolution is recorded without an integrity pin.

Channel plugins should provide `aurotrone.setupEntry` when status, channel list, or SecretRef scans need to identify configured accounts without loading the full runtime. The setup entry should expose channel metadata plus setup-safe config, status, and secrets adapters; keep network clients, gateway listeners, and transport runtimes in the main extension entrypoint.

Before the first setup-entry load, Aurotrone applies the selected plugin root's file-boundary and hardlink policy, even when discovery metadata is already cached. Validated setup modules remain cached for that plugin cache generation; this check does not rediscover metadata on each status call.

Runtime entrypoint fields do not override package-boundary checks for source entrypoint fields. For example, `aurotrone.runtimeExtensions` cannot make an escaping `aurotrone.extensions` path loadable.

`aurotrone.install.allowInvalidConfigRecovery` is intentionally narrow. It does not make arbitrary broken configs installable. It allows install flows to recover only from config issues attributable to the bundled plugin being installed: a missing owned plugin load path, an unknown or invalid `channels.<id>` entry for that plugin, a `plugins.entries.<id>` entry that requires compiled runtime output, or a `tools.web.search.provider` value naming that plugin. Unrelated config errors still block install and send operators to `aurotrone doctor --fix`.

`aurotrone.channel.persistedAuthState` is package metadata for a tiny checker module:

```json
{
  "aurotrone": {
    "channel": {
      "id": "matrix",
      "persistedAuthState": {
        "specifier": "./auth-presence",
        "exportName": "hasAnyMatrixAuth",
        "exportNameAsync": "hasAnyMatrixAuthAsync",
        "backingStore": "plugin-state"
      }
    }
  }
}
```

Use it when setup, doctor, status, or read-only presence flows need a cheap yes/no auth check before the full channel plugin loads. Persisted auth state is not configured channel state: do not use this metadata to auto-enable plugins, repair runtime dependencies, or decide whether a channel runtime should load. The target export should be a small function that reads persisted state only; do not route it through the full channel runtime barrel.

Database-backed checkers should also declare `exportNameAsync`, naming an awaited
checker in the same module. Runtime discovery prefers that export and awaits its
boolean result; use a worker-owned state store inside it. Keep `exportName` for
older hosts during the compatibility window. Hosts may use the synchronous export
when no awaited companion is declared, but never retry a failed awaited checker
through the synchronous export.
Older hosts ignore `exportNameAsync` and call `exportName` synchronously; do not
change that export to return a Promise.

A `persistedAuthState` checker whose data comes exclusively from the host's keyed plugin-state store may declare `"backingStore": "plugin-state"`. Before loading that checker, Aurotrone asks the existing state-read owner whether the backing database is definitely absent. An active retained snapshot, cached open handle, existing file or symlink, or uncertain filesystem result keeps the normal checker path. The absence result is not cached, so state created later in the same process is still discovered. This fact does not establish authentication or grant state access; the checker still validates existing records. Omit it for checkers that can find persisted auth in other stores or files. Older hosts ignore the optional fact and run the checker normally.

`aurotrone.channel.configuredState` supports cheap configured checks. Prefer declarative env metadata when environment variables are sufficient:

```json
{
  "aurotrone": {
    "channel": {
      "id": "telegram",
      "configuredState": {
        "env": {
          "allOf": ["TELEGRAM_BOT_TOKEN"]
        }
      }
    }
  }
}
```

Use `env.allOf` when every listed variable is required and `env.anyOf` when any one non-empty variable is enough. If a tiny non-runtime check needs more than environment metadata, use `specifier` plus `exportName` as shown for `persistedAuthState`. A complete, non-empty `specifier` and `exportName` pair takes precedence over `env`. If either field is absent or blank, the check uses its `env` metadata without loading a module.

Declared `configuredState` metadata owns both positive and negative bootstrap
results. A negative result does not fall through to runtime hooks or stored
credentials. Channels without that declaration retain the legacy
`config.hasConfiguredState` fallback. Operational checks that require current
stored credentials use `config.hasConfiguredStateAsync`; keep them separate
from activation based on config and environment variables.

For both state checks, Aurotrone builds rewrite source specifiers only for complete module pairs, naming the exact emitted JavaScript artifact, including its `.js` or `.cjs` extension. Env-backed incomplete pairs are preserved unchanged. Built checkout metadata uses paths relative to the plugin root; standalone packages use the plugin-local `dist/` directory.

## Discovery precedence (duplicate plugin ids)

Aurotrone discovers plugins from explicit `plugins.load.paths` entries, the current workspace root (`<workspace>/.aurotrone/extensions`), bundled plugins shipped with Aurotrone, and global install locations (`~/.aurotrone/extensions` plus tracked install paths). Discovery order alone does not determine which copy loads.

If two distinct plugin roots share the same `id`, only the **highest-precedence** manifest is kept; lower-precedence duplicates are dropped instead of loading beside it. Precedence, highest to lowest:

1. **Config-selected** — a path explicitly selected in `plugins.load.paths`
2. **Source-checkout bundled** — a compiled bundled plugin inside the running host's source checkout, or a bundled plugin inside the checkout selected by `AUROTRONE_DEV_SOURCE_ROOT`
3. **Global install matching a tracked install record** — an installed global candidate whose path matches its install record, managed by `aurotrone plugins install`/`aurotrone plugins update`
4. **Bundled** — other plugins shipped with Aurotrone
5. **Workspace** — plugins discovered relative to the current workspace
6. **Untracked global** — other plugins discovered in the global root

Implications:

- When the workspace extensions root resolves to the global extensions root (for example, when the workspace is your home directory), Aurotrone scans it only as a global source. Installed plugins retain their installation provenance and official trust checks.
- An auto-discovered workspace or untracked global copy will not shadow a bundled plugin, even when its id is enabled or allowlisted. `plugins.allow` and `plugins.entries.<id>.enabled` control load permission, not source selection.
- To override a bundled plugin intentionally, select its path via `plugins.load.paths`. A tracked global install can also override an ordinary bundled copy, but not a development-source bundled copy.
- Explicit config-selected overrides emit one informational diagnostic per plugin per discovery generation, without a config warning. Ambiguous selections and other unexpected duplicates still warn and identify the discarded copy and selected source. Intentional tracked-install overrides of ordinary bundled copies do not emit duplicate warnings.
