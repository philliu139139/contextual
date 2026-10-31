#!/usr/bin/env node
/** Build v5/data/zh-trad-index.json from CC-CEDICT (trad→simp for heads whose simp is in zh-dict). */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = path.join(root, 'data/raw/cedict_1_0_ts_utf-8_mdbg.txt.gz');
const dict = JSON.parse(fs.readFileSync(path.join(root, 'v5/data/zh-dict.json'), 'utf8'));
const text = zlib.gunzipSync(fs.readFileSync(raw)).toString('utf8');
const index = Object.create(null);
for (const line of text.split('\n')) {
  if (!line || line.startsWith('#')) continue;
  const m = /^(\S+)\s+(\S+)\s+\[/.exec(line);
  if (!m) continue;
  const [, trad, simp] = m;
  if (trad !== simp && dict[simp]) index[trad] = simp;
}
const out = path.join(root, 'v5/data/zh-trad-index.json');
fs.writeFileSync(out, JSON.stringify(index));
console.log('wrote', out, Object.keys(index).length, 'entries');
