#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEMP_DIR="$(mktemp -d /tmp/lumen-sprite-memory.XXXXXXXX)"
trap 'rm -f "$TEMP_DIR/project"; rmdir "$TEMP_DIR"' EXIT
ln -s "$ROOT_DIR" "$TEMP_DIR/project"
cd "$ROOT_DIR"

# GJS 1.82 misdecodes some non-ASCII module paths. Each measurement uses a
# separate process so that the previous mode's allocations do not carry over.
for mode in current cache all; do
    gjs -m "$TEMP_DIR/project/tests/benchmark-sprite-memory.js" "$mode"
done
