import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const rootDir = __dirname;

const htmlOutputPaths: Record<string, string> = {
  'src/popup/popup.html': 'popup/popup.html',
  'src/options/options.html': 'options/options.html',
  'src/sidepanel/sidepanel.html': 'sidepanel/sidepanel.html',
  'src/pdf/viewer.html': 'pdf/viewer.html'
};

function emitDirectory(
  context: { emitFile: (file: { type: 'asset'; fileName: string; source: Buffer }) => string },
  sourceDir: string,
  outputDir: string
): void {
  for (const entry of readdirSync(sourceDir)) {
    const sourcePath = resolve(sourceDir, entry);
    const targetName = `${outputDir}/${entry}`;
    if (statSync(sourcePath).isDirectory()) {
      emitDirectory(context, sourcePath, targetName);
      continue;
    }
    context.emitFile({ type: 'asset', fileName: targetName, source: readFileSync(sourcePath) });
  }
}

function extensionAssetsPlugin(): Plugin {
  return {
    name: 'extension-assets',
    enforce: 'post',
    buildStart() {
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: readFileSync(resolve(rootDir, 'src/manifest.json'), 'utf-8')
      });

      const localesDir = resolve(rootDir, '_locales');
      for (const locale of readdirSync(localesDir, { withFileTypes: true })) {
        if (!locale.isDirectory()) continue;
        const localeDir = resolve(localesDir, locale.name);
        for (const file of readdirSync(localeDir)) {
          this.emitFile({
            type: 'asset',
            fileName: `_locales/${locale.name}/${file}`,
            source: readFileSync(resolve(localeDir, file))
          });
        }
      }

      const pdfDistDir = resolve(rootDir, 'node_modules/pdfjs-dist');
      this.emitFile({
        type: 'asset',
        fileName: 'pdf/pdf.worker.min.mjs',
        source: readFileSync(resolve(pdfDistDir, 'build/pdf.worker.min.mjs'))
      });
      this.emitFile({
        type: 'asset',
        fileName: 'pdf/LICENSE_PDFJS',
        source: readFileSync(resolve(pdfDistDir, 'LICENSE'))
      });
      emitDirectory(this, resolve(pdfDistDir, 'cmaps'), 'pdf/cmaps');
      emitDirectory(this, resolve(pdfDistDir, 'standard_fonts'), 'pdf/standard_fonts');
      emitDirectory(this, resolve(pdfDistDir, 'wasm'), 'pdf/wasm');
    },
    generateBundle(_options, bundle) {
      for (const [fileName, output] of Object.entries(bundle)) {
        const target = htmlOutputPaths[fileName];
        if (!target) continue;
        delete bundle[fileName];
        output.fileName = target;
        bundle[target] = output;
      }
    }
  };
}

export default defineConfig({
  plugins: [extensionAssetsPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: resolve(rootDir, 'src/popup/popup.html'),
        options: resolve(rootDir, 'src/options/options.html'),
        sidepanel: resolve(rootDir, 'src/sidepanel/sidepanel.html'),
        pdfViewer: resolve(rootDir, 'src/pdf/viewer.html'),
        background: resolve(rootDir, 'src/background/background.ts')
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith('.html')) {
            return '[name].[ext]';
          }
          return 'assets/[name].[ext]';
        }
      }
    }
  }
});
