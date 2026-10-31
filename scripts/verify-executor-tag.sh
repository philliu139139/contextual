#!/usr/bin/env bash
set -e

HOOK=".githooks/commit-msg"
if [ ! -x "$HOOK" ]; then
    chmod +x "$HOOK"
fi

TEMP_MSG=$(mktemp)
trap 'rm -f "$TEMP_MSG"' EXIT

echo "Verifying commit-msg hook..."

echo "feat: untagged commit" > "$TEMP_MSG"
if "$HOOK" "$TEMP_MSG"; then
    echo "FAIL: expected rejection for untagged commit" >&2
    exit 1
else
    echo "PASS: rejected untagged commit"
fi

echo "feat(p1): feature with codex-magpie" > "$TEMP_MSG"
if "$HOOK" "$TEMP_MSG"; then
    echo "PASS: accepted tagged commit"
else
    echo "FAIL: expected acceptance for tagged commit" >&2
    exit 1
fi

echo "Merge branch 'master'" > "$TEMP_MSG"
if "$HOOK" "$TEMP_MSG"; then
    echo "PASS: accepted merge commit"
else
    echo "FAIL: expected acceptance for merge commit" >&2
    exit 1
fi

echo "All verification checks passed successfully."
