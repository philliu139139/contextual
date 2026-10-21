import { describe, test, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

describe('Build and Manifest Artifacts', () => {
  test('manifest.json exists and is valid', () => {
    const manifestPath = path.join('src', 'manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const content = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    expect(content.manifest_version).toBe(3);
    expect(content.name).toBeDefined();
  });
});
