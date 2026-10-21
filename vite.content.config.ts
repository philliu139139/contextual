import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const rootDir = __dirname;

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    lib: {
      entry: resolve(rootDir, 'src/content/content.ts'),
      name: 'ZhExtContent',
      formats: ['iife'],
      fileName: () => 'content.js'
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        extend: true
      }
    }
  }
});
