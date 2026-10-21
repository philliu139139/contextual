import { describe, test, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

describe('Manifest Source References', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join('src', 'manifest.json'), 'utf-8'));

  function sourcePath(assetPath: string): string {
    if (assetPath.startsWith('assets/')) return path.join('public', assetPath);
    if (assetPath.endsWith('.html')) return path.join('src', assetPath);
    if (assetPath === 'background.js') return path.join('src', 'background', 'background.ts');
    if (assetPath === 'content.js') return path.join('src', 'content', 'content.ts');
    if (assetPath.endsWith('.js')) return path.join('src', assetPath.replace(/\.js$/, '.ts'));
    return path.join('src', assetPath);
  }

  test('manifest source files referenced by the extension exist', () => {
    const referenced = [
      manifest.action.default_popup,
      manifest.options_ui.page,
      manifest.side_panel.default_path,
      manifest.background.service_worker,
      ...manifest.content_scripts.flatMap((script: { js?: string[]; css?: string[] }) => [
        ...(script.js ?? []),
        ...(script.css ?? [])
      ]),
      ...Object.values(manifest.action.default_icon)
    ];

    expect(manifest.manifest_version).toBe(3);
    for (const assetPath of referenced) {
      expect(fs.existsSync(sourcePath(assetPath)), `Missing source for ${assetPath}`).toBe(true);
    }
    expect(fs.existsSync(path.join('_locales', manifest.default_locale, 'messages.json'))).toBe(true);
  });
});
