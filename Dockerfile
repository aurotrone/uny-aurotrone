# Opt-in plugin dependencies and supported runtime builds (space- or comma-separated ids).
# Manifest ids and existing source-directory names are accepted.
# Example: docker build --build-arg AUROTRONE_EXTENSIONS="diagnostics-otel,matrix" .
#
# Multi-stage build produces a minimal runtime image without build tools,
# source code, or Bun. Works with Docker, Buildx, and Podman.
# The dependency manifest stages extract only package.json files, so the main
# build layer is not invalidated by unrelated source changes.
#
# Build stages use full trixie; the runtime image is always trixie-slim.
ARG AUROTRONE_RUNTIME_ASSETS=runtime-assets
ARG AUROTRONE_INSTALLED_RUNTIME_INPUT=installed-runtime-directory-input
ARG AUROTRONE_EXTENSIONS=""
ARG AUROTRONE_BUNDLED_PLUGIN_DIR=extensions
ARG AUROTRONE_DOCKER_BUILD_NODE_OPTIONS="--max-old-space-size=8192"
ARG AUROTRONE_DOCKER_BUILD_TSDOWN_MAX_OLD_SPACE_MB=""
ARG AUROTRONE_DOCKER_BUILD_SKIP_DTS=1
ARG AUROTRONE_NODE_TRIXIE_IMAGE="docker.io/library/node:24.24.0-trixie@sha256:a9ccfa0a937cdfbe4d6ffe4ed62802b88bdb2fcaf3d4ab7ac300e6d3f006c70d"
ARG AUROTRONE_NODE_TRIXIE_SLIM_IMAGE="docker.io/library/node:24.24.0-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7"
ARG AUROTRONE_NODE_TRIXIE_SLIM_DIGEST="sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7"
# Keep in sync with .github/actions/setup-node-env/action.yml and seed-bun-from-image.mjs.
# To update: docker buildx imagetools inspect docker.io/oven/bun:<version> and use the manifest-list digest.
ARG AUROTRONE_BUN_IMAGE="docker.io/oven/bun:1.4.4@sha256:1d22548f177f4ff38e0c15baa3c2c46c6c2060ba2d1bc573bb4720b407548f1d"

# Base images are pinned to SHA256 digests for reproducible builds.
# Dependabot refreshes these reviewed base snapshots; runtime stages apply
# current Debian security updates separately.
# To update, run: docker buildx imagetools inspect docker.io/library/node:24-trixie and
# docker.io/library/node:24-trixie-slim (or podman) and replace the digests above with the
# current multi-arch manifest list entries.

FROM ${AUROTRONE_NODE_TRIXIE_IMAGE} AS workspace-deps
ARG AUROTRONE_EXTENSIONS
ARG AUROTRONE_BUNDLED_PLUGIN_DIR
# Frozen installs validate every lockfile importer's manifest, including unselected plugins.
# Stage all workspace manifests, then filter dependency installation separately.
# Manifest-only bundled plugins remain valid selections but need no workspace metadata.
# Use COPY because build-context bind mounts are unreliable across supported
# Podman/Buildah hosts. Full trees stay in this disposable stage; later stages
# receive only extracted manifests.
COPY scripts/lib/docker-plugin-selection.mjs /tmp/docker-plugin-selection.mjs
COPY scripts/lib/root-package-bundled-plugin-excludes.mjs /tmp/root-package-bundled-plugin-excludes.mjs
COPY package.json /tmp/package.json
COPY packages /tmp/packages
COPY examples /tmp/examples
COPY ${AUROTRONE_BUNDLED_PLUGIN_DIR} /tmp/${AUROTRONE_BUNDLED_PLUGIN_DIR}
RUN mkdir -p /out/packages /out/examples "/out/${AUROTRONE_BUNDLED_PLUGIN_DIR}" && \
    for manifest in /tmp/packages/*/package.json /tmp/examples/*/package.json "/tmp/${AUROTRONE_BUNDLED_PLUGIN_DIR}"/*/package.json; do \
      [ -f "$manifest" ] || continue; \
      manifest_path="${manifest#/tmp/}"; \
      mkdir -p "/out/${manifest_path%/package.json}" && \
      cp "$manifest" "/out/$manifest_path"; \
    done && \
    node /tmp/docker-plugin-selection.mjs "/tmp/${AUROTRONE_BUNDLED_PLUGIN_DIR}" "$AUROTRONE_EXTENSIONS" \
      > /out/aurotrone-selected-plugin-dirs && \
    node /tmp/docker-plugin-selection.mjs "/tmp/${AUROTRONE_BUNDLED_PLUGIN_DIR}" "$AUROTRONE_EXTENSIONS" \
      --required-platform-packages > /out/aurotrone-required-platform-packages && \
    node /tmp/docker-plugin-selection.mjs "/tmp/${AUROTRONE_BUNDLED_PLUGIN_DIR}" "$AUROTRONE_EXTENSIONS" \
      --build-workspaces /tmp/package.json > /out/aurotrone-build-plugin-dirs && \
    node /tmp/docker-plugin-selection.mjs "/tmp/${AUROTRONE_BUNDLED_PLUGIN_DIR}" "$AUROTRONE_EXTENSIONS" \
      --required-bundled /tmp/package.json > /out/aurotrone-workspace-plugin-dirs

# Shared manifest-only inputs. Both installs start without node_modules so pnpm
# never has to rename a dependency directory inherited from an OverlayFS layer.
FROM ${AUROTRONE_NODE_TRIXIE_IMAGE} AS dependency-inputs
ARG AUROTRONE_BUNDLED_PLUGIN_DIR

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY node-version.mjs ./
COPY node-sqlite.mjs ./
COPY node-sqlite-capabilities.mjs ./
COPY runtime-process-bootstrap.generated.mjs ./
COPY runtime-process-scripts.generated.mjs ./
COPY node-runtime-update.mjs ./
COPY node-runtime-recovery.mjs ./
COPY cli-parent-lifetime.mjs ./
COPY node-runtime-env.mjs ./
COPY cli-invocation.mjs ./
COPY cli-root-options.mjs gateway-run-argv.mjs gateway-shutdown-budget.mjs ./
COPY node-host-launcher.mjs ./
COPY node-compile-cache.mjs ./
COPY docker-entrypoint.mjs ./
COPY aurotrone.mjs release-launcher-forward.mjs ./
COPY ui/package.json ./ui/package.json
COPY tools/solid-lint/package.json ./tools/solid-lint/package.json
COPY patches ./patches
COPY scripts/postinstall-bundled-plugins.mjs scripts/preinstall-package-manager-warning.mjs scripts/windows-cmd-helpers.mjs scripts/prepare-git-hooks.mjs scripts/check-install-dependency-ownership.mjs ./scripts/
COPY scripts/lib/package-dist-imports.mjs ./scripts/lib/package-dist-imports.mjs
COPY scripts/lib/javascript-statements.mjs ./scripts/lib/javascript-statements.mjs
COPY scripts/lib/package-lifecycle-marker.mjs ./scripts/lib/package-lifecycle-marker.mjs
COPY scripts/lib/fs-safe-prebuild.mjs ./scripts/lib/fs-safe-prebuild.mjs
COPY scripts/lib/fs-safe-npm-cli-preload.generated.mjs ./scripts/lib/fs-safe-npm-cli-preload.generated.mjs
COPY scripts/lib/fs-safe-npm-cli-protocol.mjs ./scripts/lib/fs-safe-npm-cli-protocol.mjs
COPY scripts/docker/verify-fs-safe-native.mjs ./scripts/docker/verify-fs-safe-native.mjs
COPY scripts/docker/verify-native-addons.sh ./scripts/docker/verify-native-addons.sh

COPY --from=workspace-deps /out/packages/ ./packages/
COPY --from=workspace-deps /out/examples/ ./examples/
COPY --from=workspace-deps /out/${AUROTRONE_BUNDLED_PLUGIN_DIR}/ ./${AUROTRONE_BUNDLED_PLUGIN_DIR}/
COPY --from=workspace-deps /out/aurotrone-workspace-plugin-dirs /tmp/aurotrone-workspace-plugin-dirs
COPY --from=workspace-deps /out/aurotrone-build-plugin-dirs /tmp/aurotrone-build-plugin-dirs
COPY --from=workspace-deps /out/aurotrone-selected-plugin-dirs /tmp/aurotrone-selected-plugin-dirs
COPY --from=workspace-deps /out/aurotrone-required-platform-packages /tmp/aurotrone-required-platform-packages

# ── Production dependencies ────────────────────────────────────
FROM dependency-inputs AS production-deps
ARG AUROTRONE_BUNDLED_PLUGIN_DIR
RUN --mount=type=cache,id=aurotrone-pnpm-store,target=/root/.local/share/pnpm/store,sharing=locked \
    set -eu; set -- --filter . --filter ./ui --filter './packages/*'; \
    while IFS= read -r ext; do \
      set -- "$@" --filter "./${AUROTRONE_BUNDLED_PLUGIN_DIR}/$ext"; \
    done < /tmp/aurotrone-workspace-plugin-dirs; \
    NODE_OPTIONS=--max-old-space-size=2048 pnpm install --frozen-lockfile --prod "$@" \
      --config.supportedArchitectures.os=linux \
      --config.supportedArchitectures.cpu="$(node -p 'process.arch')" \
      --config.supportedArchitectures.libc=glibc
RUN sh scripts/docker/verify-native-addons.sh

# ── Build ──────────────────────────────────────────────────────
FROM ${AUROTRONE_BUN_IMAGE} AS bun-binary
FROM dependency-inputs AS build
ARG AUROTRONE_BUNDLED_PLUGIN_DIR
ARG AUROTRONE_DOCKER_BUILD_NODE_OPTIONS
ARG AUROTRONE_DOCKER_BUILD_TSDOWN_MAX_OLD_SPACE_MB
ARG AUROTRONE_DOCKER_BUILD_SKIP_DTS
# Build checks inherit CI severity without changing the runtime image environment.
ARG GITHUB_ACTIONS=false

# Copy pinned Bun binary from the official image instead of fetching via curl.
COPY --from=bun-binary /usr/local/bin/bun /usr/local/bin/bun

# Reduce OOM risk on low-memory hosts during dependency installation.
# Docker builds on small VMs may otherwise fail with "Killed" (exit 137).
RUN --mount=type=cache,id=aurotrone-pnpm-store,target=/root/.local/share/pnpm/store,sharing=locked \
    set -eu; set --; \
    if [ "$AUROTRONE_BUNDLED_PLUGIN_DIR" = extensions ] && [ -s /tmp/aurotrone-build-plugin-dirs ]; then \
      set -- --filter '{.}...' --filter '{./ui}...' --filter '{./packages/*}...' \
        --filter '{./examples/*}...' --filter '{./tools/*}...'; \
      while IFS= read -r ext; do \
        set -- "$@" --filter "{./${AUROTRONE_BUNDLED_PLUGIN_DIR}/$ext}..."; \
      done < /tmp/aurotrone-build-plugin-dirs; \
    fi; \
    NODE_OPTIONS=--max-old-space-size=2048 pnpm install --frozen-lockfile "$@" \
      --config.supportedArchitectures.os=linux \
      --config.supportedArchitectures.cpu="$(node -p 'process.arch')" \
      --config.supportedArchitectures.libc=glibc

RUN sh scripts/docker/verify-native-addons.sh

# Public source provenance supplied by release automation or local setup. Keep
# these after the dependency layer so a new timestamp does not invalidate install.
ARG GIT_COMMIT=""
ARG AUROTRONE_BUILD_TIMESTAMP=""
ARG AUROTRONE_DOCKER_BUILD_VERSION=""
ENV GIT_COMMIT=${GIT_COMMIT} \
    AUROTRONE_BUILD_TIMESTAMP=${AUROTRONE_BUILD_TIMESTAMP}

COPY . .

# The build stage also backs non-root live-test containers. Build contexts preserve
# host modes, so normalize copied source readability without re-walking installed deps.
RUN find /app -path /app/node_modules -prune -o -exec chmod a+rX {} +

# Normalize extension paths now so runtime COPY preserves safe modes
# without adding a second full extensions layer.
RUN for dir in /app/${AUROTRONE_BUNDLED_PLUGIN_DIR} /app/.agent /app/.agents; do \
      if [ -d "$dir" ]; then \
        find "$dir" -type d -exec chmod 755 {} +; \
        find "$dir" -type f -exec chmod 644 {} +; \
      fi; \
    done

# Force pnpm for UI build (Bun may fail on ARM/Synology architectures)
ENV AUROTRONE_PREFER_PNPM=1
# Correction-release sources keep the base package version; official images
# stamp the complete release version before generating their build metadata.
RUN set -eu; \
    selected_plugin_dirs="$(cat /tmp/aurotrone-selected-plugin-dirs)"; \
    if [ -n "$AUROTRONE_DOCKER_BUILD_VERSION" ]; then \
      pnpm pkg set "version=$AUROTRONE_DOCKER_BUILD_VERSION"; \
    fi; \
    if [ -z "$AUROTRONE_BUILD_TIMESTAMP" ]; then \
      AUROTRONE_BUILD_TIMESTAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)"; \
      export AUROTRONE_BUILD_TIMESTAMP; \
    fi; \
    if grep -qx 'qa-lab' /tmp/aurotrone-selected-plugin-dirs; then \
      export AUROTRONE_BUILD_PRIVATE_QA=1 AUROTRONE_ENABLE_PRIVATE_QA_CLI=1; \
    fi; \
    AUROTRONE_INTERNAL_DOCKER_BUILD=1 AUROTRONE_INTERNAL_DOCKER_BUILD_PLUGIN_IDS="$selected_plugin_dirs" AUROTRONE_RUN_NODE_SKIP_DTS_BUILD="$AUROTRONE_DOCKER_BUILD_SKIP_DTS" AUROTRONE_TSDOWN_MAX_OLD_SPACE_MB="$AUROTRONE_DOCKER_BUILD_TSDOWN_MAX_OLD_SPACE_MB" NODE_OPTIONS="$AUROTRONE_DOCKER_BUILD_NODE_OPTIONS" pnpm_config_verify_deps_before_run=false pnpm build:docker; \
    AUROTRONE_INTERNAL_DOCKER_BUILD_PLUGIN_IDS="$selected_plugin_dirs" pnpm_config_verify_deps_before_run=false pnpm ui:build
RUN if grep -qx 'qa-lab' /tmp/aurotrone-selected-plugin-dirs; then \
      pnpm_config_verify_deps_before_run=false pnpm qa:lab:build && \
      mkdir -p dist/extensions/qa-lab/web && \
      rm -rf dist/extensions/qa-lab/web/dist && \
      cp -R extensions/qa-lab/web/dist dist/extensions/qa-lab/web/dist; \
    fi

# Keep compiled workspaces and generated plugin assets, but omit development
# dependency trees before merging the build output into the production install.
FROM build AS runtime-build-output
ARG AUROTRONE_BUNDLED_PLUGIN_DIR
RUN rm -rf node_modules ui/node_modules && \
    find packages "${AUROTRONE_BUNDLED_PLUGIN_DIR}" -name node_modules -prune -exec rm -rf {} +
# Private QA scenarios execute plugin test sources; normal runtime images do not.
# Prune only this runtime overlay so the build stage remains usable for tests.
RUN if ! grep -qx 'qa-lab' /tmp/aurotrone-selected-plugin-dirs; then \
      find "${AUROTRONE_BUNDLED_PLUGIN_DIR}" -type f -name '*.test.ts' -delete; \
    fi

# Inherit production dependencies instead of copying their full tree again.
# The build overlay also carries the stamped release package.json.
FROM production-deps AS runtime-assets
ARG AUROTRONE_BUNDLED_PLUGIN_DIR
COPY --from=runtime-build-output /app/ ./

# Prune omitted plugins and build metadata, then link the selected plugins'
# plugin-local dependencies under dist/extensions/<id> after package lifecycle
# cleanup so the packaged roots keep them. Keep SDK-native binaries only for
# selected plugins that explicitly require them.
RUN node scripts/postinstall-bundled-plugins.mjs && \
    AUROTRONE_EXTENSIONS="$(cat /tmp/aurotrone-selected-plugin-dirs)" AUROTRONE_BUNDLED_PLUGIN_DIR="$AUROTRONE_BUNDLED_PLUGIN_DIR" node scripts/prune-docker-plugin-dist.mjs && \
    find dist -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.map' \) -delete && \
    if [ -L /app/node_modules/@aurotrone/ai ]; then \
      ai_runtime_target="$(readlink -f /app/node_modules/@aurotrone/ai)" && \
      ai_runtime_tmp="$(mktemp -d)" && \
      cp -a "$ai_runtime_target" "$ai_runtime_tmp/ai" && \
      rm /app/node_modules/@aurotrone/ai && \
      mv "$ai_runtime_tmp/ai" /app/node_modules/@aurotrone/ai && \
      rmdir "$ai_runtime_tmp"; \
    fi && \
    rm -rf \
      /app/node_modules/aurotrone \
      /app/node_modules/.bin/aurotrone \
      /app/node_modules/.pnpm/aurotrone@*/node_modules/aurotrone && \
    if ! grep -q '^@anthropic-ai/claude-agent-sdk-' /tmp/aurotrone-required-platform-packages; then \
      find /app/node_modules/@anthropic-ai -maxdepth 1 -type d \
        -name 'claude-agent-sdk-linux-*' -exec rm -rf {} +; \
    fi && \
    node --input-type=module -e 'await import("grammy")' && \
    node scripts/check-package-dist-imports.mjs /app && \
    node scripts/docker/copy-bootstrap-scripts.mjs /app/.runtime-bootstrap && \
    mkdir -p /app/.runtime-bootstrap/scripts/docker && \
    cp scripts/docker/verify-fs-safe-native.mjs /app/.runtime-bootstrap/scripts/docker/ && \
    cp scripts/lib/guard-inventory-utils.mjs /app/.runtime-bootstrap/scripts/lib/

# Only installed assets and pinned helpers feed this route, never source builds.
FROM ${AUROTRONE_NODE_TRIXIE_IMAGE} AS installed-runtime-directory-input
WORKDIR /app
COPY --from=aurotrone_installed_runtime /app/ /app/

# Archive recipes admit the exact artifact here, after Docker snapshots the context.
FROM ${AUROTRONE_NODE_TRIXIE_IMAGE} AS installed-runtime-archive-input
ARG AUROTRONE_INSTALLED_RUNTIME_SHA256
WORKDIR /app
COPY --from=aurotrone_installed_runtime /installed-runtime.tgz /tmp/installed-runtime.tgz
RUN --network=none test "${#AUROTRONE_INSTALLED_RUNTIME_SHA256}" -eq 64 && \
    case "$AUROTRONE_INSTALLED_RUNTIME_SHA256" in *[!0-9a-f]*) exit 1;; esac && \
    printf "%s  /tmp/installed-runtime.tgz\n" "$AUROTRONE_INSTALLED_RUNTIME_SHA256" | sha256sum -c - && \
    tar -xzf /tmp/installed-runtime.tgz -C / && rm /tmp/installed-runtime.tgz

FROM ${AUROTRONE_INSTALLED_RUNTIME_INPUT} AS installed-runtime-assets
ARG AUROTRONE_EXTENSIONS
COPY pnpm-lock.yaml docker-entrypoint.mjs /app/
RUN --network=none cp -R .runtime-bootstrap/scripts/. scripts/ && \
    mkdir -p qa && \
    node .runtime-bootstrap/scripts/finalize-installed-runtime.mjs /app

FROM ${AUROTRONE_RUNTIME_ASSETS} AS selected-runtime-assets

# ── Runtime base image ──────────────────────────────────────────
FROM ${AUROTRONE_NODE_TRIXIE_SLIM_IMAGE} AS base-runtime
ARG AUROTRONE_NODE_TRIXIE_SLIM_DIGEST
LABEL org.opencontainers.image.base.name="docker.io/library/node:24.24.0-trixie-slim" \
  org.opencontainers.image.base.digest="${AUROTRONE_NODE_TRIXIE_SLIM_DIGEST}"

# ── Stage 3: Runtime ────────────────────────────────────────────
FROM base-runtime AS aurotrone-runtime
ARG AUROTRONE_BUNDLED_PLUGIN_DIR

# OCI base-image metadata for downstream image consumers.
# If you change these annotations, also update:
# - docs/install/docker/compose-operations.md ("Base image metadata" section)
# - https://docs.aurotrone.ai/install/docker
LABEL org.opencontainers.image.source="https://github.com/aurotrone/aurotrone" \
  org.opencontainers.image.url="https://aurotrone.ai" \
  org.opencontainers.image.documentation="https://docs.aurotrone.ai/install/docker" \
  org.opencontainers.image.licenses="MIT" \
  org.opencontainers.image.title="Aurotrone" \
  org.opencontainers.image.description="Aurotrone gateway and CLI runtime container image"

WORKDIR /app

# Install runtime utilities, SQLite NOCOW repair tools, and llama-server OpenMP.
# `ca-certificates` ships in `trixie` (full) but not in `trixie-slim`,
# so it must be installed explicitly here. Without it `/etc/ssl/certs/`
# stays empty and every HTTPS outbound dies at TLS handshake with
# `error setting certificate file`.
# The runtime image must include the SSH client because the sandbox backend
# spawns `ssh` directly, and trixie-slim does not provide it.
# Apply current Debian point-release security fixes even when the pinned base
# digest predates them, without waiting for a base-digest refresh.
RUN --mount=type=cache,id=aurotrone-trixie-apt-cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=aurotrone-trixie-apt-lists,target=/var/lib/apt,sharing=locked \
    apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get dist-upgrade -y && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      acl ca-certificates curl e2fsprogs git hostname libgomp1 lsof openssh-client openssl procps psmisc python3 tini && \
    update-ca-certificates

# Keep npm as an operator-facing capability while replacing the base image's
# bundled CLI dependency tree with the current release. The published package
# omits its dev tools, so hide their metadata during the script-free refresh.
RUN npm install --global npm@latest && \
    npm_dir="$(npm root --global)/npm" && \
    cp "$npm_dir/package.json" /tmp/npm-package.json && \
    node -e 'const fs = require("node:fs"); const file = process.argv[1]; const packageJson = JSON.parse(fs.readFileSync(file, "utf8")); delete packageJson.devDependencies; fs.writeFileSync(file, `${JSON.stringify(packageJson, null, 2)}\n`);' "$npm_dir/package.json" && \
    npm update --prefix "$npm_dir" --omit=dev --ignore-scripts --no-audit --no-fund && \
    mv /tmp/npm-package.json "$npm_dir/package.json" && \
    npm cache clean --force

RUN chown node:node /app
# The image owns this installation: `aurotrone update` names the image update instead of
# replacing code in a container layer that recreation discards.
RUN printf '%s\n' '{"schemaVersion":1,"owner":"container-image","displayName":"the Aurotrone container image","updateHint":"Pull the new image and recreate the container to update this Gateway."}' > /app/aurotrone-install-owner.json && \
    chown node:node /app/aurotrone-install-owner.json

COPY --from=selected-runtime-assets --chown=node:node /app/dist ./dist
COPY --from=selected-runtime-assets --chown=node:node /app/node_modules ./node_modules
COPY --from=selected-runtime-assets --chown=node:node /app/package.json .
COPY --from=selected-runtime-assets --chown=node:node /app/pnpm-lock.yaml .
COPY --from=selected-runtime-assets --chown=node:node /app/pnpm-workspace.yaml .
COPY --from=selected-runtime-assets --chown=node:node /app/patches ./patches
COPY --from=selected-runtime-assets --chown=node:node /app/node-version.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/node-sqlite.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/node-sqlite-capabilities.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/runtime-process-bootstrap.generated.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/runtime-process-scripts.generated.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/node-runtime-update.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/node-runtime-recovery.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/cli-parent-lifetime.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/node-runtime-env.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/cli-invocation.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/cli-root-options.mjs /app/gateway-run-argv.mjs /app/gateway-shutdown-budget.mjs ./
COPY --from=selected-runtime-assets --chown=node:node /app/node-host-launcher.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/node-compile-cache.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/docker-entrypoint.mjs .
COPY --from=selected-runtime-assets --chown=node:node /app/aurotrone.mjs /app/release-launcher-forward.mjs ./
COPY --from=selected-runtime-assets --chown=node:node /app/.runtime-bootstrap/scripts ./scripts
COPY --from=selected-runtime-assets --chown=node:node /app/${AUROTRONE_BUNDLED_PLUGIN_DIR} ./${AUROTRONE_BUNDLED_PLUGIN_DIR}
COPY --from=selected-runtime-assets --chown=node:node /app/skills ./skills
COPY --from=selected-runtime-assets --chown=node:node /app/docs ./docs
COPY --from=selected-runtime-assets --chown=node:node /app/qa ./qa
RUN node /app/scripts/docker/verify-fs-safe-native.mjs --package-root /app --mode require

# Validate the three version surfaces in every release-built runtime variant.
ARG AUROTRONE_DOCKER_BUILD_VERSION
RUN if [ -n "$AUROTRONE_DOCKER_BUILD_VERSION" ]; then \
      test "$(node -p "require(\"/app/package.json\").version")" = "$AUROTRONE_DOCKER_BUILD_VERSION"; \
      test "$(node -p "require(\"/app/dist/build-info.json\").version")" = "$AUROTRONE_DOCKER_BUILD_VERSION"; \
      test "$(node /app/aurotrone.mjs --version | cut -d ' ' -f 2)" = "$AUROTRONE_DOCKER_BUILD_VERSION"; \
    fi

# Keep pnpm available in the runtime image for container-local workflows.
# Use a shared Corepack home so the non-root `node` user does not need a
# first-run network fetch when invoking pnpm. Warm in /app to also record
# its pinned toolchain metadata before offline runtime use.
ENV COREPACK_HOME=/usr/local/share/corepack
RUN install -d -m 0755 "$COREPACK_HOME" && \
    corepack enable && \
    pnpm_spec="$(node -p "require('./package.json').packageManager")" && \
    for attempt in 1 2 3 4 5; do \
      if corepack prepare "$pnpm_spec" --activate; then \
        break; \
      fi; \
      if [ "$attempt" -eq 5 ]; then \
        exit 1; \
      fi; \
      sleep $((attempt * 2)); \
    done && \
    corepack "$pnpm_spec" --version && \
    chmod a+r /app/pnpm-lock.yaml && \
    chmod -R a+rX "$COREPACK_HOME"

# Install additional system packages needed by your skills or extensions.
# Example: docker build --build-arg AUROTRONE_IMAGE_APT_PACKAGES="python3 wget" .
# Legacy alias: AUROTRONE_DOCKER_APT_PACKAGES is still accepted as a fallback.
ARG AUROTRONE_IMAGE_APT_PACKAGES
ARG AUROTRONE_DOCKER_APT_PACKAGES=""
ENV PATH="/home/node/.local/bin:${PATH}"
RUN --mount=type=cache,id=aurotrone-trixie-apt-cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=aurotrone-trixie-apt-lists,target=/var/lib/apt,sharing=locked \
    packages="${AUROTRONE_IMAGE_APT_PACKAGES:-$AUROTRONE_DOCKER_APT_PACKAGES}"; \
    if [ -n "$packages" ]; then \
      apt-get update && \
      DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends $packages; \
    fi

# Install additional Python packages needed by your plugins or skills.
# Example: docker build --build-arg AUROTRONE_IMAGE_PIP_PACKAGES="requests humanize" .
ARG AUROTRONE_IMAGE_PIP_PACKAGES=""
RUN --mount=type=cache,id=aurotrone-trixie-apt-cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=aurotrone-trixie-apt-lists,target=/var/lib/apt,sharing=locked \
    if [ -n "$AUROTRONE_IMAGE_PIP_PACKAGES" ]; then \
      if ! python3 -m pip --version >/dev/null 2>&1; then \
        apt-get update && \
        DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends python3-pip; \
      fi && \
      python3 -m pip install --no-cache-dir --break-system-packages $AUROTRONE_IMAGE_PIP_PACKAGES; \
    fi

# Optionally install Chromium distributions for browser automation.
# Legacy 1 keeps full Chromium and headless shell; explicit chromium or
# headless-shell installs only that distribution; managed shell use requires an
# explicit executablePath on a separate headless browser profile.
# Must run after node_modules COPY so playwright-core is available.
ARG AUROTRONE_INSTALL_BROWSER=""
ENV PLAYWRIGHT_BROWSERS_PATH=/home/node/.cache/ms-playwright
RUN --mount=type=cache,id=aurotrone-trixie-apt-cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=aurotrone-trixie-apt-lists,target=/var/lib/apt,sharing=locked \
    set -eu; \
    case "$AUROTRONE_INSTALL_BROWSER" in \
      ""|0) exit 0 ;; \
      1) set -- ;; \
      chromium) set -- --no-shell ;; \
      headless-shell) set -- --only-shell ;; \
      *) echo 'AUROTRONE_INSTALL_BROWSER must be empty, 0, 1, chromium, or headless-shell' >&2; exit 1 ;; \
    esac; \
    install -d -m 0755 -o node -g node "$(dirname "$PLAYWRIGHT_BROWSERS_PATH")" && \
    mkdir -p "$PLAYWRIGHT_BROWSERS_PATH" && \
    node /app/node_modules/playwright-core/cli.js install --with-deps "$@" chromium && \
    chown -R node:node "$PLAYWRIGHT_BROWSERS_PATH"

# Optionally install Docker CLI for sandbox container management.
# Build with: docker build --build-arg AUROTRONE_INSTALL_DOCKER_CLI=1 ...
# Adds ~50MB. Only the CLI is installed — no Docker daemon.
# Required for agents.defaults.sandbox to function in Docker deployments.
ARG AUROTRONE_INSTALL_DOCKER_CLI=""
ARG AUROTRONE_DOCKER_GPG_FINGERPRINT="9DC858229FC7DD38854AE2D88D81803C0EBFCD88"
RUN --mount=type=cache,id=aurotrone-trixie-apt-cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=aurotrone-trixie-apt-lists,target=/var/lib/apt,sharing=locked \
    if [ -n "$AUROTRONE_INSTALL_DOCKER_CLI" ]; then \
      apt-get update && \
      DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates curl gnupg && \
      install -m 0755 -d /etc/apt/keyrings && \
      # Verify Docker apt signing key fingerprint before trusting it as a root key.
      # Require exactly one primary key (`pub` in --with-colons; subkeys use `sub`) so we
      # never pin the first fingerprint while apt trusts extra keys from the same file.
      # Update AUROTRONE_DOCKER_GPG_FINGERPRINT when Docker rotates release keys.
      curl -fsSL --connect-timeout 10 --max-time 120 \
        https://download.docker.com/linux/debian/gpg -o /tmp/docker.gpg.asc && \
      expected_fingerprint="$(printf '%s' "$AUROTRONE_DOCKER_GPG_FINGERPRINT" | tr '[:lower:]' '[:upper:]' | tr -d '[:space:]')" && \
      docker_gpg_pub_count="$(gpg --batch --show-keys --with-colons /tmp/docker.gpg.asc | awk -F: '$1 == "pub" { c++ } END { print c+0 }')" && \
      if [ "$docker_gpg_pub_count" != "1" ]; then \
        echo "ERROR: Docker apt key must contain exactly one public key (found $docker_gpg_pub_count); refusing a multi-key file." >&2; \
        exit 1; \
      fi && \
      actual_fingerprint="$(gpg --batch --show-keys --with-colons /tmp/docker.gpg.asc | awk -F: '$1 == "fpr" { print toupper($10); exit }')" && \
      if [ -z "$actual_fingerprint" ] || [ "$actual_fingerprint" != "$expected_fingerprint" ]; then \
        echo "ERROR: Docker apt key fingerprint mismatch (expected $expected_fingerprint, got ${actual_fingerprint:-<empty>})" >&2; \
        exit 1; \
      fi && \
      gpg --dearmor -o /etc/apt/keyrings/docker.gpg /tmp/docker.gpg.asc && \
      rm -f /tmp/docker.gpg.asc && \
      chmod a+r /etc/apt/keyrings/docker.gpg && \
      printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/debian trixie stable\n' \
        "$(dpkg --print-architecture)" > /etc/apt/sources.list.d/docker.list && \
      apt-get update && \
      DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        docker-ce-cli docker-compose-plugin; \
    fi

# Expose the CLI binary without requiring npm global writes as non-root.
RUN ln -sf /app/aurotrone.mjs /usr/local/bin/aurotrone \
 && chmod 755 /app/aurotrone.mjs

# Pre-create default named-volume mount points so first-run Docker volumes copy
# node ownership from the image instead of starting as root-owned directories.
# NOTE: /home/node/.config must be created with node ownership first so that
# the leaf /home/node/.config/aurotrone inherits the correct parent permissions.
# Without this, install -d leaves /home/node/.config as root:root.
RUN chmod 0755 /home/node
RUN install -d -m 0755 -o node -g node /home/node/.config && \
    install -d -m 0700 -o node -g node \
      /home/node/.aurotrone \
      /home/node/.aurotrone/workspace \
      /home/node/.config/aurotrone && \
    stat -c '%U:%G %a' /home/node/.aurotrone | grep -qx 'node:node 700' && \
    stat -c '%U:%G %a' /home/node/.aurotrone/workspace | grep -qx 'node:node 700' && \
    stat -c '%U:%G %a' /home/node/.config | grep -qx 'node:node 755' && \
    stat -c '%U:%G %a' /home/node/.config/aurotrone | grep -qx 'node:node 700'

ENV NODE_ENV=production
# Limit glibc arena fragmentation; container environment overrides remain authoritative.
ENV MALLOC_ARENA_MAX=2

# Security hardening: Run as non-root user
# The node:24-trixie image includes a 'node' user (uid 1000)
# This reduces the attack surface by preventing container escape via root privileges
USER node

# Verify the shipped toolchain needs no privileged writes or first-run downloads.
RUN COREPACK_ENABLE_NETWORK=0 PNPM_CONFIG_OFFLINE=true pnpm --version

# Start gateway server with default config.
# In a detected container, an unset gateway.bind defaults to auto (0.0.0.0)
# so port forwarding and container-network ingress can reach it; Tailscale
# Serve/Funnel instead forces loopback. Non-loopback startup still requires
# configured authentication. The image defines no host port publication;
# actual reachability depends on the runtime and network
# topology. Peers on the same container network and hosts with a route to its
# address can reach the listener. Set gateway.bind to loopback explicitly for a
# loopback-only listener; host networking changes what that interface represents.
#
# Built-in probe endpoints for container health checks:
#   - GET /healthz (liveness), GET /startupz (startup/traffic admission),
#     and GET /readyz (channel-aware readiness)
#   - aliases: /health, /startup, and /ready
HEALTHCHECK --interval=3m --timeout=10s --start-period=15s --retries=3 \
  CMD ["node", "dist/docker-healthcheck.js"]
ENTRYPOINT ["tini", "-s", "--", "node", "/app/docker-entrypoint.mjs"]
CMD ["node", "aurotrone.mjs", "gateway"]
