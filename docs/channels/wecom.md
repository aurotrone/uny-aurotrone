---
summary: "Install the external WeCom plugin and find its versioned setup documentation"
read_when:
  - You want to connect Aurotrone to WeCom
  - You need the supported WeCom plugin and its setup documentation
title: "WeCom"
---

Aurotrone exposes WeCom through the external
`@wecom/wecom-aurotrone-plugin` package maintained by the Tencent WeCom team.
The plugin is listed in Aurotrone's official channel catalog but is not bundled
with the core install.

## Install

```bash
aurotrone channels add --channel wecom
aurotrone channels status --channel wecom
```

The Aurotrone catalog installs an exact version of
`@wecom/wecom-aurotrone-plugin`. Start the Gateway if it is offline; see
[Apply changes and inspect](/plugins/manage-plugins#apply-changes-and-inspect).

## Configure

WeCom credentials, connection modes, callback routes, and access-control
behavior belong to the external plugin and can change independently of
Aurotrone. Follow the
[package documentation](https://www.npmjs.com/package/@wecom/wecom-aurotrone-plugin)
for the installed release before configuring the channel.

When upgrading the plugin independently, keep using the documentation for the
installed version.
