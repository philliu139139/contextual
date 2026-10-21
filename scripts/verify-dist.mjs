import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(rootDir, 'dist');
const errors = [];

function fail(message) {
  errors.push(message);
}

function checkFile(relativePath, label) {
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    fail(`${label}: path is missing`);
    return;
  }
  if (!existsSync(join(distDir, relativePath))) {
    fail(`${label}: missing dist/${relativePath}`);
  }
}

function checkHtmlAssets(relativePath, label) {
  const htmlPath = join(distDir, relativePath);
  if (!existsSync(htmlPath)) return;

  const html = readFileSync(htmlPath, 'utf-8');
  const references = [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)=["']([^"']+)["']/gi)];
  for (const [, reference] of references) {
    if (/^(?:[a-z]+:|#)/i.test(reference)) continue;
    const cleanReference = reference.split(/[?#]/, 1)[0];
    const target = cleanReference.startsWith('/')
      ? join(distDir, cleanReference.slice(1))
      : resolve(dirname(htmlPath), cleanReference);
    if (!existsSync(target)) {
      fail(`${label}: broken HTML asset reference ${reference}`);
    }
  }
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(join(distDir, 'manifest.json'), 'utf-8'));
} catch (error) {
  fail(`manifest.json: ${error.message}`);
}

if (manifest) {
  if (manifest.manifest_version !== 3) {
    fail(`manifest_version: expected 3, got ${manifest.manifest_version}`);
  }

  checkFile(manifest.action?.default_popup, 'action.default_popup');
  checkFile(manifest.options_ui?.page, 'options_ui.page');
  checkFile(manifest.side_panel?.default_path, 'side_panel.default_path');
  checkFile(manifest.background?.service_worker, 'background.service_worker');
  checkFile('pdf/viewer.html', 'pdf.viewer');
  checkFile('pdf/pdf.worker.min.mjs', 'pdf.worker');
  if (!existsSync(join(distDir, 'pdf/cmaps'))) {
    fail('pdf.cmaps: missing dist/pdf/cmaps');
  }

  const contentScripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  if (contentScripts.length === 0) {
    fail('content_scripts: expected at least one content script');
  }
  for (const [index, script] of contentScripts.entries()) {
    for (const file of script.js ?? []) {
      checkFile(file, `content_scripts[${index}].js`);
      const scriptPath = join(distDir, file);
      if (existsSync(scriptPath) && /^\s*(?:import|export)\s/m.test(readFileSync(scriptPath, 'utf-8'))) {
        fail(`content_scripts[${index}].js: ${file} contains an import or export statement`);
      }
    }
    for (const file of script.css ?? []) {
      checkFile(file, `content_scripts[${index}].css`);
    }
  }

  const iconPaths = new Set();
  for (const [size, file] of Object.entries(manifest.icons ?? {})) {
    iconPaths.add([`icons.${size}`, file]);
  }
  for (const [size, file] of Object.entries(manifest.action?.default_icon ?? {})) {
    iconPaths.add([`action.default_icon.${size}`, file]);
  }
  if (iconPaths.size === 0) {
    fail('icons: no manifest icons declared');
  }
  for (const [label, file] of iconPaths) {
    checkFile(file, label);
  }

  if (!manifest.default_locale) {
    fail('default_locale: missing');
  } else {
    checkFile(`_locales/${manifest.default_locale}/messages.json`, 'default locale messages');
  }

  checkHtmlAssets(manifest.action?.default_popup, 'action.default_popup');
  checkHtmlAssets(manifest.options_ui?.page, 'options_ui.page');
  checkHtmlAssets(manifest.side_panel?.default_path, 'side_panel.default_path');
  checkHtmlAssets('pdf/viewer.html', 'pdf.viewer');
}

if (errors.length > 0) {
  console.error('Extension dist verification failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Extension dist verification passed.');
