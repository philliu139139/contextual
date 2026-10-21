import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const RAW_GZ = path.join(__dirname, '../data/raw/cedict_1_0_ts_utf-8_mdbg.txt.gz');
const OUT_DIR = path.join(__dirname, '../public/dict');
const OUT_JSON = path.join(OUT_DIR, 'cedict.json');
const OUT_GZ = path.join(OUT_DIR, 'cedict.json.gz');

export interface DictEntry {
  t: string;
  s: string;
  p: string;
  d: string[];
}

function main() {
  const checkOnly = process.argv.includes('--check-only');
  if (checkOnly) {
    if (fs.existsSync(OUT_JSON) || fs.existsSync(OUT_GZ)) {
      console.log('Dictionary artifacts exist.');
      process.exit(0);
    } else {
      console.log('Dictionary artifacts missing.');
      process.exit(1);
    }
  }

  console.log('Building dictionary from CC-CEDICT...');
  if (!fs.existsSync(RAW_GZ)) {
    console.error('Raw CEDICT not found at', RAW_GZ);
    process.exit(1);
  }

  const fileBuffer = fs.readFileSync(RAW_GZ);
  const uncompressed = zlib.gunzipSync(fileBuffer).toString('utf-8');
  const lines = uncompressed.split('\n');

  const entries: DictEntry[] = [];
  for (let line of lines) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    const bracketOpen = line.indexOf('[');
    const bracketClose = line.indexOf(']', bracketOpen);
    const slashOpen = line.indexOf('/', bracketClose);
    const slashClose = line.lastIndexOf('/');
    if (bracketOpen > 0 && bracketClose > bracketOpen && slashOpen > bracketClose && slashClose > slashOpen) {
      const head = line.slice(0, bracketOpen).trim();
      const space = head.indexOf(' ');
      if (space === -1) continue;
      const trad = head.slice(0, space);
      const simp = head.slice(space + 1);
      const pinyin = line.slice(bracketOpen + 1, bracketClose);
      const defsStr = line.slice(slashOpen + 1, slashClose);
      const defs = defsStr.split('/').map((d) => d.trim()).filter(Boolean);
      entries.push({ t: trad, s: simp, p: pinyin, d: defs });
    }
  }

  if (!fs.existsSync(OUT_DIR)) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
  }

  const jsonStr = JSON.stringify(entries);
  fs.writeFileSync(OUT_JSON, jsonStr, 'utf-8');
  const gzipped = zlib.gzipSync(jsonStr);
  fs.writeFileSync(OUT_GZ, gzipped);

  console.log(`Successfully built dictionary: ${entries.length} entries.`);
  console.log(`JSON size: ${(jsonStr.length / 1024 / 1024).toFixed(2)} MB`);
  console.log(`Gzipped JSON size: ${(gzipped.length / 1024 / 1024).toFixed(2)} MB`);
}

main();
