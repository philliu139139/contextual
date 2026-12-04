# Legacy Extension Archival & Repo Consolidation Record

- **Date**: 2026-12-04
- **Consolidated `master` baseline**: built on top of `6947831` (2026-11-11 `cursor/bugfix-review-d74f`, incorporating `seg-speed/*`, `p1/h`, `streaming/proxy`, sentence-pair/paragraph-card libraries, QA trace viewer, and 2026-11-11 bugfixes).
- **Previous `master` tip**: `4b1b284` (2026-11-03), permanently preserved via `archive/master-2026-11-03` and `archive/pre-consolidation-2026-12-04`.
- **Previous legacy tag**: `legacy-src-final` (`af22339`).

## What Was Archived (Removed from Active Tree)

The pre-v5 TypeScript/Vite extension prototype (last modified 2026-10-21) was retired so the repository has a single unambiguous extension product (`v5/`):

- `src/` (legacy TS extension)
- `tests/` (legacy `src/` Vitest & E2E suites)
- `_locales/` (legacy `src/core/i18n.ts` catalogs)
- `public/` (legacy Vite static assets)
- `tools/ocr-eval/` (D-12 deferred scanned-PDF OCR evaluation scripts)
- Root `CHROMEWEBSTORE.md`, `tsconfig.json`, `vite.config.ts`, `vite.content.config.ts`, `vitest.config.ts`
- Legacy build scripts: `scripts/build-dict.mjs`, `scripts/make-icons.mjs`, `scripts/verify-dist.mjs`

## What Was Retained

- `v5/` — Active Contextual Chrome MV3 extension, dictionary data, libraries, and tests
- `proxy/` — Active Cloudflare Worker translation/alignment/AI proxy
- `server/` — Cloudflare Worker + D1 account & vocabulary sync backend (kept intact for future sign-in/sync integration)
- `data/raw/cedict_1_0_ts_utf-8_mdbg.txt.gz` — Raw CC-CEDICT source used by `scripts/build-trad-index.mjs`
- `scripts/` — Active v5 data/bundle helpers and git hook scripts
- `docs/`, `AGENTS.md`, `THIRD_PARTY_NOTICES.md`, `LICENSE`

## Permanent Archive Tags (All Pushed to `origin`)

Every unmerged branch and pre-consolidation state was preserved with an annotated Git tag before branch cleanup:

| Tag | Preserved Ref |
| --- | --- |
| `legacy-src-final` | Pre-PR-#1 `master` containing `src/` |
| `archive/master-2026-11-03` | `origin/master` (`4b1b284`) |
| `archive/pre-consolidation-2026-12-04` | `origin/master` (`4b1b284`) |
| `archive/pr-32-bugfix-review` | `origin/cursor/bugfix-review-d74f` (`6947831`) |
| `archive/p1-h` | `origin/p1/h` (`557a28c`) |
| `archive/streaming-proxy` | `origin/streaming/proxy` (`bda1eb7`) |
| `archive/seg-speed-integ` | `origin/seg-speed/integ` (`5ab1798`) |
| `archive/seg-speed-model` | `origin/seg-speed/model` (`13394ff`) |
| `archive/seg-speed-seg` | `origin/seg-speed/seg` (`d7384fa`) |
| `archive/seg-speed-gate-env` | `origin/seg-speed/gate-env` (`8cd6bf0`) |
| `archive/pr-1-retire-legacy` | `origin/cursor/retire-legacy-extension-14fe` |
| `archive/pr-3-v5-tools-cleanup` | `origin/cursor/v5-tools-cleanup-dcdf` |
| `archive/pr-5-v5-demo-cleanup` | `origin/cursor/v5-demo-cleanup-1e6d` |
| `archive/pr-9-proxy-docs` | `origin/cursor/proxy-docs-contract-04e8` |
| `archive/pr-12-fix-valid-groups` | `origin/cursor/fix-valid-groups-8b2e` |
| `archive/audit-v5-stale-instructions` | `origin/audit/v5-stale-user-instructions-1026` |
| `archive/proxy-repro-fixes` | `origin/cursor/proxy-repro-fixes-93c5` |
| `archive/docs-design-resources` | `origin/docs/design-resources` |

## How to Recover Any Archived File or Branch

```bash
# Inspect any archived file without modifying your working tree
git show archive/pre-consolidation-2026-12-04:src/manifest.json

# Restore a file or directory from the pre-consolidation snapshot
git checkout archive/pre-consolidation-2026-12-04 -- src/

# Create a branch from any archived snapshot
git checkout -b recover-p1-h archive/p1-h
```
