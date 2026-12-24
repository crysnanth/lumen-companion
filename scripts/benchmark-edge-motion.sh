#!/usr/bin/env bash
set -euo pipefail
root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
temp_dir="$(mktemp -d /tmp/lumen-edge-benchmark.XXXXXXXX)"
trap 'rm -f "$temp_dir/project"; rmdir "$temp_dir"' EXIT
ln -s "$root_dir" "$temp_dir/project"
gjs -m "$temp_dir/project/scripts/benchmark-edge-motion.js" "$(getconf CLK_TCK)" "${1:-1000000}"
