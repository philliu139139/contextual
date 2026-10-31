# Git Hooks Installation

To enforce required executor tags (`codex-magpie`, `codex-dahl`, `codex-ifm`, `cursor-composer`, `cursor-grok`) on commits, install the repository git hooks by running:

```bash
bash scripts/install-git-hooks.sh
```

This configures `git config core.hooksPath .githooks`. Merge commits are automatically exempted.
