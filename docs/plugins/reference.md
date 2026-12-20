---
summary: "Pointer to the generated Aurotrone plugin reference pages"
read_when:
  - You need a reference page for a specific Aurotrone plugin
  - You are auditing plugin docs coverage
title: "Plugin reference"
---

<!-- Generated file. Do not edit by hand.
Run `pnpm plugins:inventory:gen` to rebuild it. -->

This section holds one reference page for each Aurotrone plugin. Each page states
the package, the install route, and the surface the plugin adds.

This page is a pointer, not the index. The browsable list of all
154 generated plugin reference pages lives in
[Plugin inventory](/plugins/plugin-inventory), sorted by distribution, package,
and description.

## How this page is built

Aurotrone generates this page from the top-level
`extensions/*/aurotrone.plugin.json` manifests. Package metadata enriches
entries when `package.json` is present. Regenerate the page with:

```bash
pnpm plugins:inventory:gen
```
