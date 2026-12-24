#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# GJS 1.82 can misdecode non-ASCII module paths. A temporary symlink keeps
# module imports on an ASCII path while the working directory stays at root.
TEST_ROOT="$ROOT_DIR"
if (LC_ALL=C; [[ "$ROOT_DIR" == *[![:print:]]* ]]); then
    TEST_TMP="$(mktemp -d /tmp/lumen-tests.XXXXXXXX)"
    ln -s "$ROOT_DIR" "$TEST_TMP/project"
    TEST_ROOT="$TEST_TMP/project"
    trap 'rm -f "$TEST_TMP/project"; rmdir "$TEST_TMP"' EXIT
fi

test_files=(
    tests/agent-adapters.test.js
    tests/attention-bubbles.test.js
    tests/animation-controller.test.js
    tests/autonomous-walker.test.js
    tests/behavior-animation.test.js
    tests/behavior-controller.test.js
    tests/behavior-preferences.test.js
    tests/bubble-focus.test.js
    tests/bubble-message.test.js
    tests/bubble-position.test.js
    tests/claude-hook-mapper.test.js
    tests/companion-quality.test.js
    tests/codex-hook-mapper.test.js
    tests/config-store.test.js
    tests/dialogue-controller.test.js
    tests/dialogue-orchestration.test.js
    tests/dialogue-timeout.test.js
    tests/edge-motion-research.test.js
    tests/event-transport.test.js
    tests/hook-installer.test.js
    tests/hover-recovery.test.js
    tests/idle-scheduling.test.js
    tests/integration-preferences.test.js
    tests/local-dialogues.test.js
    tests/integration-status.test.js
    tests/input-reply-contract.test.js
    tests/interactions.test.js
    tests/monitor-geometry.test.js
    tests/pet-controller.test.js
    tests/pet-panel-formatter.test.js
    tests/position-store.test.js
    tests/shell-drag-gesture.test.js
    tests/sound-controller.test.js
    tests/sprite-catalog.test.js
    tests/sprite-geometry.test.js
    tests/state-machine.test.js
)

for test_file in "${test_files[@]}"; do
    printf '==> %s\n' "$test_file"
    gjs -m "$TEST_ROOT/$test_file"
done

printf '==> glib-compile-schemas --strict --dry-run gnome-extension/schemas\n'
glib-compile-schemas --strict --dry-run gnome-extension/schemas
printf '==> Python quality tests\n'
python3 -B -m unittest discover -s tests -p 'test_*.py'
printf 'PASS: %d GJS test files and schema validation\n' "${#test_files[@]}"
