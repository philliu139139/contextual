# Contextual 语境通

Chinese reading-learning Chrome extension (Manifest V3) with inline English translations, click-to-lookup local dictionary cards, floating quick controls, a Cloudflare Worker AI proxy, and an account/sync backend.

## Repository Layout

| Directory | Role |
| --- | --- |
| `v5/` | Active Chrome MV3 extension (`manifest.json`, `background.js`, `content.js`, `content/ball.js`, `side_panel.*`, `options.*`, `lib/`, `data/`, `tools/`) |
| `proxy/` | Cloudflare Worker proxy for streaming/batch translation, word alignment, and contextual AI explanations |
| `server/` | Cloudflare Worker + D1 account authentication and vocabulary sync backend (ready for future v5 integration) |
| `data/` | Raw CC-CEDICT source archive used to rebuild `v5/data/zh-trad-index.json` |
| `scripts/` | Unified test runner, dictionary/bundle builders, and Git hook setup |
| `docs/` | Architecture, API, local backend setup, pending product decisions, and archival records |

> The legacy pre-v5 TypeScript extension (`src/`) was retired on 2026-12-04 and is permanently preserved in Git tags (`legacy-src-final`, `archive/pre-consolidation-2026-12-04`). See [docs/legacy-removal.md](docs/legacy-removal.md).

## Prerequisites

- Node.js 20+ & npm
- Python 3 (for extension ZIP packaging)

## Loading the Extension in Chrome

1. Open `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked** and select the `v5/` directory (or build a clean release ZIP with `npm run pack:v5` and unpack `zh-ext-v5-preview.zip`).

## Development & Testing

```bash
# Run all proxy offline tests + all pure-Node v5 tests
npm test

# Run individual suites
npm run test:proxy
npm run test:v5
npm run test:server   # requires `npm --prefix server ci` once

# Build clean v5 extension package (excludes tools, docs, and demo preview files)
npm run pack:v5
```

## Git Hooks

Install the commit-message validation hook (requiring an approved executor tag):

```bash
bash scripts/install-git-hooks.sh
```

See [docs/git-hooks.md](docs/git-hooks.md) and [AGENTS.md](AGENTS.md) for details.
