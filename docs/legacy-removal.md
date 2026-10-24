# Legacy extension removal

- Date: 2026-10-24
- Base commit: `af22339b151898ab6c1a947099465de5d5e85683` (master tip before this change; `fix(v5): preserve translations when session snapshots exceed quota`)
- Tag: `legacy-src-final` (annotated tag pushed to `origin`, points at that commit)
- Why: the owner retired the pre-v5 TypeScript extension. `v5/` is the product. `v5/` and `proxy/` do not import the deleted tree.

Searched `v5/` and `proxy/` (imports, manifest, HTML, `v5/tools/build-zip.py`) plus root config. Nothing there references `src/`, `tests/`, `server/`, `_locales/`, `scripts/`, `public/`, `data/`, or `tools/`. `proxy/src` is the proxy's own source.

## Deleted

| Path | Approx. size | What it was |
| --- | --- | --- |
| `src/` | 52 files, 7,044 lines | TypeScript MV3 extension: word book, review, sync, PDF reader, subtitle lookup |
| `tests/` | 27 files, 2,987 lines | Vitest unit tests and Puppeteer e2e for that extension, including two PDF fixtures |
| `server/` | 28 files, 5,411 lines | Cloudflare Worker sync and account backend for that extension |
| `_locales/` | 10 files, 4,123 lines | Chrome i18n catalogs used only by that extension |
| `scripts/` | 3 files, 248 lines | Dictionary build, icon generation, and `dist/` verification for the Vite build |
| `public/` | 3 PNG files, 451 bytes | Placeholder icons for the old package (`v5/icons/` is separate) |
| `data/` | 1 gzip, 3,981,634 bytes | Raw CC-CEDICT dump read by `scripts/build-dict.mjs` and `tools/ocr-eval` |
| `tools/` | 10 files, 1,336 lines | PaddleOCR evaluation for the retired scanned-PDF feature |
| `docs/API.md` | 270 lines | HTTP contract for the retired sync server |
| `docs/BACKEND-LOCAL.md` | 142 lines | Local setup for that server |
| `docs/DECISIONS-PENDING.md` | 90 lines | Product decisions for the retired extension |
| `docs/DEV-PLAN.md` | 306 lines | Milestone plan for the retired extension |
| `docs/OCR-EVAL.md` | 66 lines | PaddleOCR evaluation report |
| `vite.config.ts` | 106 lines | Vite build of the retired extension pages and service worker |
| `vite.content.config.ts` | 23 lines | Vite build of the retired content script |
| `vitest.config.ts` | 8 lines | Vitest config for `tests/` |
| `tsconfig.json` | 12 lines | Typecheck include for `src/`, `scripts/`, and `tests/` |
| `package-lock.json` | 1,580 lines | Lockfile for the retired root toolchain |
| `CHROMEWEBSTORE.md` (root) | 114 lines | Store listing for the retired extension |

Root `package.json` dropped its scripts and dependencies (`vite`, `vitest`, `typescript`, `pdfjs-dist`, `puppeteer-core`, `fake-indexeddb`, `@types/chrome`, `@types/node`). The file remains as a pointer at `v5/` and `proxy/`, version `5.0.0`, `private: true`. `.gitignore` dropped entries that only matched the deleted dictionary output and OCR eval caches.

## Kept

- `v5/` — current extension. No files in it were edited.
- `proxy/` — translation proxy that v5 calls. It is not the retired sync server. No files in it were edited.
- `LICENSE` — repository license. CC-CEDICT still applies to v5.
- `.npmrc` — npm cache path. Not specific to the retired extension.
- `THIRD_PARTY_NOTICES.md` — CC-CEDICT notice kept and pointed at `v5/data/zh-dict.json`. The PDF.js section was removed with the retired PDF reader.

## Ambiguous

Nothing was kept because of uncertainty. Closest calls, deleted after search showed no `v5/` or `proxy/` use:

- `data/raw/cedict_1_0_ts_utf-8_mdbg.txt.gz` — upstream dictionary dump. v5 already ships `v5/data/zh-dict.json` and does not read this file.
- `docs/DECISIONS-PENDING.md` and `docs/DEV-PLAN.md` — decision log for the retired extension. Full text is on the tag.
- Root `CHROMEWEBSTORE.md` — store copy for the retired extension. Current listing is `v5/CHROMEWEBSTORE.md`.
- `server/` — wordbook sync API. v5 sends paragraphs to `proxy/`.

## Restore

```sh
git checkout legacy-src-final -- src/
```

The same command works for `tests/`, `server/`, `_locales/`, `scripts/`, `public/`, `data/`, `tools/`, and for single files such as `docs/DEV-PLAN.md` or `vite.config.ts`. Restoring `docs/` brings the five legacy docs back and leaves this file in place.

## Checked after deletion

```
node v5/tools/cedict-test.mjs
# cedict: 5 examples passed
# exit 0

node v5/tools/background-test.mjs
# PASS first click is recoverable when panel starts after the word message
# PASS public gov.cn news article can ask for consent
# PASS government login and password pages remain blocked
# PASS session snapshot quota cannot discard a successful translation
# exit 0

python3 v5/tools/build-zip.py
# /workspace/zh-ext-v5-preview.zip 1931612 bytes
# exit 0
```

`v5/tools/content-test.mjs` (and the other browser scripts listed in `v5/README.md`) exit 1 with `ERR_MODULE_NOT_FOUND` for `/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js`. That path is absent on this machine. The scripts were not modified.
