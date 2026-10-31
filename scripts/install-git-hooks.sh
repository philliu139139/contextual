#!/usr/bin/env bash
set -e
git config core.hooksPath .githooks
chmod +x .githooks/commit-msg
echo "Git hooks successfully installed to .githooks."
