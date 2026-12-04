#!/usr/bin/env node
/**
 * Rebuild v5/data/offline-examples.json + zh-tags.json from zh-dictionary sources.
 * Prefers SPIKE_OUT or vendor checkout; never copies AISHELL sentences.
 *
 * Usage:
 *   SPIKE_OUT=/workspace/spikes/wordmap-zhdict/out \
 *   ZH_DICT_DATA=/workspace/spikes/wordmap-zhdict/vendor/zh-dictionary/data \
 *   HSK_CSV=/workspace/zh-ext-design/data/hsk30/hsk30.csv \
 *   node scripts/build-offline-examples.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'v5', 'data');
const SPIKE_OUT = process.env.SPIKE_OUT || '';
const ZH_DATA = process.env.ZH_DICT_DATA || '';
const HSK_CSV = process.env.HSK_CSV || '';

function parseCsvLine(line) {
  const cols = [];
  let cur = '',
    inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      inQ = !inQ;
      continue;
    }
    if (c === ',' && !inQ) {
      cols.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  cols.push(cur);
  return cols;
}

function loadHsk13(csvPath) {
  const set = new Set();
  if (!csvPath || !fs.existsSync(csvPath)) return set;
  for (const line of fs.readFileSync(csvPath, 'utf8').trim().split(/\n/).slice(1)) {
    const cols = parseCsvLine(line);
    const lvl = Number(cols[5]);
    if (!(lvl >= 1 && lvl <= 3)) continue;
    const simp = String(cols[1] || '').split('|')[0];
    if (/[\u4e00-\u9fff]/.test(simp)) set.add(simp);
  }
  return set;
}

function readJsonMaybeGz(p) {
  const buf = fs.readFileSync(p);
  if (p.endsWith('.gz')) return JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
  return JSON.parse(buf.toString('utf8'));
}

function buildExamplesFromSlim(slimPath) {
  const src = readJsonMaybeGz(slimPath);
  const slim = {};
  for (const [w, sents] of Object.entries(src)) {
    const keep = [];
    for (const s of sents) {
      if (s?.source !== 'tatoeba' || !s.en) continue;
      const item = { text: s.text, en: s.en, id: s.id };
      if (s.by) item.by = s.by;
      keep.push(item);
      if (keep.length >= 3) break;
    }
    if (keep.length) slim[w] = keep;
  }
  return slim;
}

function buildExamplesFromShards(dataDir, hsk) {
  const slim = {};
  const shardCache = new Map();
  for (const w of hsk) {
    const shard = path.join(dataDir, 'sentences', 'shards', `${w.codePointAt(0) % 256}.json`);
    if (!fs.existsSync(shard)) continue;
    if (!shardCache.has(shard)) shardCache.set(shard, JSON.parse(fs.readFileSync(shard, 'utf8')));
    const sents = shardCache.get(shard)[w] || [];
    const keep = [];
    for (const s of sents) {
      if (s?.source !== 'tatoeba' || !s.en) continue;
      const item = { text: s.text, en: s.en, id: s.id };
      if (s.by) item.by = s.by;
      keep.push(item);
      if (keep.length >= 3) break;
    }
    if (keep.length) slim[w] = keep;
  }
  return slim;
}

function buildTags(zhPath) {
  const zh = readJsonMaybeGz(zhPath);
  const tags = {};
  for (const [w, entry] of Object.entries(zh)) {
    const list = Array.isArray(entry) ? entry : [entry];
    const tset = new Set();
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      for (const t of e.tags || []) if (['slang', 'internet', 'vulgar'].includes(t)) tset.add(t);
    }
    if (tset.size) tags[w] = [...tset].sort();
  }
  return tags;
}

fs.mkdirSync(OUT_DIR, { recursive: true });

let examples;
const slimCandidate = SPIKE_OUT ? path.join(SPIKE_OUT, 'sentences-hsk13-slim.json') : '';
if (slimCandidate && fs.existsSync(slimCandidate)) {
  examples = buildExamplesFromSlim(slimCandidate);
} else if (ZH_DATA && HSK_CSV && fs.existsSync(path.join(ZH_DATA, 'sentences', 'shards'))) {
  examples = buildExamplesFromShards(ZH_DATA, loadHsk13(HSK_CSV));
} else {
  console.error('Need SPIKE_OUT/sentences-hsk13-slim.json or ZH_DICT_DATA + HSK_CSV');
  process.exit(1);
}

let tags;
const zhCandidate = [
  SPIKE_OUT && path.join(SPIKE_OUT, 'zh-dictionary.json.gz'),
  ZH_DATA && path.join(ZH_DATA, 'zh', 'dictionary.json'),
]
  .filter(Boolean)
  .find((p) => fs.existsSync(p));
if (!zhCandidate) {
  console.error('Need zh dictionary JSON (gz or plain)');
  process.exit(1);
}
tags = buildTags(zhCandidate);

const examplesPath = path.join(OUT_DIR, 'offline-examples.json');
const tagsPath = path.join(OUT_DIR, 'zh-tags.json');
fs.writeFileSync(examplesPath, JSON.stringify(examples));
fs.writeFileSync(tagsPath, JSON.stringify(tags));
fs.writeFileSync(
  path.join(OUT_DIR, 'offline-examples.meta.json'),
  JSON.stringify(
    {
      source: 'https://github.com/fbngrm/zh-dictionary',
      scope: 'HSK1-3 Tatoeba example sentences with English (max 3 per word)',
      licenses: {
        code: 'MIT',
        'data/zh tags': 'CC0 1.0',
        tatoeba: 'CC BY 2.0 FR',
        aishell: 'Apache-2.0 (not bundled)',
      },
      attribution:
        'Example sentences from Tatoeba (https://tatoeba.org). Each sentence shows 「Tatoeba #<id> · @<author>」 with a link to https://tatoeba.org/sentences/show/<id>.',
      generatedAt: new Date().toISOString(),
      wordCount: Object.keys(examples).length,
      tagWordCount: Object.keys(tags).length,
    },
    null,
    2
  )
);

console.log(
  JSON.stringify(
    {
      examplesPath,
      tagsPath,
      words: Object.keys(examples).length,
      tagged: Object.keys(tags).length,
      examplesBytes: fs.statSync(examplesPath).size,
      tagsBytes: fs.statSync(tagsPath).size,
    },
    null,
    2
  )
);
