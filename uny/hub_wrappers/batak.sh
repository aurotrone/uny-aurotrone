#!/usr/bin/env bash
# UNY hub wrapper: batak (goose CLI) ko headless task chalata hai.
# Usage: batak.sh "task text"   — result stdout pe, exit code goose ka.
set -uo pipefail
TASK="${1:-}"
if [ -z "$TASK" ]; then
  echo "batak wrapper: task text chahiye (argv[1])" >&2
  exit 2
fi
if ! command -v goose >/dev/null 2>&1; then
  echo "batak wrapper: 'goose' binary PATH me nahi (batak/goose install karo)" >&2
  exit 3
fi
exec goose run --no-session -t "$TASK"
