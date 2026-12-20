# @aurotrone/pixverse-provider

Official PixVerse video generation provider plugin for Aurotrone.

This plugin registers PixVerse as a `video_generate` provider for text-to-video and image-to-video workflows.

## Install

```bash
aurotrone plugins install @aurotrone/pixverse-provider
```

Restart the Gateway after installing or updating the plugin.

## Configure

Store your PixVerse API key in Aurotrone config or expose the supported environment variable to the Gateway. Then select PixVerse as a video generation provider.

Full setup and model/provider examples:

- https://docs.aurotrone.ai/providers/pixverse

## Package

- Plugin id: `pixverse`
- Package: `@aurotrone/pixverse-provider`
- Minimum Aurotrone host: `2026.5.26`
