#!/usr/bin/env bash
# UNY WhatsApp bridge launcher (runner ka UNY_WACONNECT isse chalata hai)
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
if [ ! -d node_modules ]; then
  npm install --no-audit --no-fund --loglevel=error
fi
exec node wa_bridge.mjs
