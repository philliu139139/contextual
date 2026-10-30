# Third-Party Notices

## CC-CEDICT
- License: Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)
- Source: MDBG (https://www.mdbg.net/chinese/dictionary?page=cc-cedict)
- License text: https://creativecommons.org/licenses/by-sa/4.0/
- Referenced work: CEDICT - Copyright (C) 1997, 1998 Paul Andrew Denisowski
- Version bundled: 2026-10-19 (data/raw/cedict_1_0_ts_utf-8_mdbg.txt.gz, 125,303 entries)
- Changes made: converted to a compact JSON format by scripts/build-dict.mjs; entries are not edited.
- Also derived: `v5/data/zh-trad-index.json` (traditional→simplified word map for heads whose simplified form is in `zh-dict.json`) and the single-char map in `v5/lib/zh-simplify.js` (one-to-many traditional characters are omitted so the original glyph is kept).
- Generated dictionary data files distributed with this extension also fall under CC BY-SA 4.0.

## PDF.js (pdfjs-dist)
- Version bundled: 6.4.299
- License: Apache License 2.0 (verified with `npm view pdfjs-dist license`)
- Copyright: Copyright 2012 Mozilla Foundation and contributors
- Source: https://github.com/mozilla/pdf.js
- License text: https://www.apache.org/licenses/LICENSE-2.0
- Bundled files: pdf.js library, `pdf.worker.min.mjs`, predefined CMap data, standard font data, and WebAssembly image decoders.

The predefined Adobe CMap files are Copyright 1990-2009 Adobe Systems Incorporated and are distributed under the BSD 3-Clause license included at `pdfjs-dist/cmaps/LICENSE`.

The standard font files include Liberation fonts (Copyright 2007-2011 Red Hat, Inc., GPLv2 with font exception) and Foxit PDFium fonts (Copyright 2014 PDFium Authors, BSD 3-Clause). Their full license texts are bundled under `pdf/standard_fonts/`.

The WebAssembly image decoders include PDFium/Mozilla components under Apache-2.0, BSD, and MIT licenses; full notices are bundled under `pdf/wasm/`.

## wordMAP (npm `wordmap` 0.6.2)
- License: ISC (per npm/package.json; upstream GitHub repo has no LICENSE file)
- Copyright: unfoldingWord contributors
- Source: https://www.npmjs.com/package/wordmap · https://github.com/unfoldingWord/wordMAP
- Bundled as: `v5/lib/wordmap.min.js` (esbuild browser minify of the npm package; no source copied from the GitHub repository)
- Peer dependency bundled: `wordmap-lexer` 0.3.5 (MIT)

## zh-dictionary offline packs
- Upstream: https://github.com/fbngrm/zh-dictionary
- Code: MIT
- `data/zh` tags (`v5/data/zh-tags.json`) and gloss pack for tag-only words (`v5/data/zh-extra.json`): CC0 1.0
- Tatoeba example sentences (`v5/data/offline-examples.json`): CC BY 2.0 FR — each sentence attributes `Tatoeba #<id> · @<author>` with link to https://tatoeba.org/sentences/show/<id>
- AISHELL sentences are not bundled (Apache-2.0)
- Rebuild: `SPIKE_OUT=... ZH_DICT_DATA=... HSK_CSV=... node scripts/build-offline-examples.mjs`
