#!/usr/bin/env node
/** Bundle npm wordmap@0.6.2 (+ wordmap-lexer) into v5/lib/wordmap.min.js. No GitHub source copy. */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'v5', 'lib', 'wordmap.min.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-bundle-'));
fs.writeFileSync(
  path.join(tmp, 'package.json'),
  JSON.stringify({ type: 'module', dependencies: { wordmap: '0.6.2', 'wordmap-lexer': '0.3.5' } })
);
fs.writeFileSync(
  path.join(tmp, 'entry.js'),
  "import WordMAP from 'wordmap';\nglobalThis.ZX_WORDMAP = WordMAP.default || WordMAP;\n"
);
execSync('npm install --silent', { cwd: tmp, stdio: 'inherit' });
execSync(
  `npx --yes esbuild entry.js --bundle --minify --format=iife --platform=browser --outfile=${JSON.stringify(out)}`,
  { cwd: tmp, stdio: 'inherit' }
);
console.log(out, fs.statSync(out).size);
