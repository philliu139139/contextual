import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const rootDir = __dirname;

const htmlOutputPaths: Record<string, string> = {
  'src/popup/popup.html': 'popup/popup.html',
  'src/options/options.html': 'options/options.html',
  'src/sidepanel/sidepanel.html': 'sidepanel/sidepanel.html'
};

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
    rollupOptions: {
      input: {
        popup: resolve(rootDir, 'src/popup/popup.html'),
        options: resolve(rootDir, 'src/options/options.html'),
        sidepanel: resolve(rootDir, 'src/sidepanel/sidepanel.html'),
        background: resolve(rootDir, 'src/background/background.ts'),
        content: resolve(rootDir, 'src/content/content.ts')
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
