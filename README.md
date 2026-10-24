# Contextual 语境通

Manifest V3 extension that shows English glosses under Chinese paragraphs and looks words up in a local dictionary. The extension source is `v5/`. Translation and alignment go through the Cloudflare Worker in `proxy/`.

The previous extension was retired on 2026-10-24. The removal record is [`docs/legacy-removal.md`](docs/legacy-removal.md).

## Load in Chrome

1. Open `chrome://extensions/`
2. Enable Developer mode
3. Click "Load unpacked" and select the `v5/` directory

Permissions, the welcome flow, and the zip/test commands are in [`v5/README.md`](v5/README.md). Store-listing notes are in [`v5/CHROMEWEBSTORE.md`](v5/CHROMEWEBSTORE.md). Proxy setup is in [`proxy/README.md`](proxy/README.md).

## Zip

```sh
python3 v5/tools/build-zip.py
```

Writes `zh-ext-v5-preview.zip` in the repository root.

## Tests

From `v5/`:

```sh
node tools/background-test.mjs
node tools/cedict-test.mjs
node tools/content-test.mjs
node tools/content-edge-test.mjs
node tools/worker-lifetime-test.mjs
node tools/session-quota-test.mjs
node tools/shoot.mjs
node tools/user-realistic.mjs /path/to/extracted/extension
```

`background-test.mjs` and `cedict-test.mjs` run in Node. The other scripts launch a browser through the environment's Puppeteer. See [`v5/README.md`](v5/README.md).
