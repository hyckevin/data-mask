import { builtinModules } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'vite';

const nodeExternals = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
  'pdfjs-dist',
  'pdfjs-dist/legacy/build/pdf.mjs',
]);

export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist-hub',
    emptyOutDir: true,
    target: 'node20',
    minify: false,
    ssr: true,
    rollupOptions: {
      input: {
        cli: path.resolve(__dirname, 'src/hub/cli.ts'),
        'hook-runner': path.resolve(__dirname, 'src/hub/hookRunner.ts'),
        'http-api': path.resolve(__dirname, 'src/hub/httpApi.ts'),
      },
      external: (id) =>
        nodeExternals.has(id) ||
        id.startsWith('node:') ||
        id.startsWith('pdfjs-dist/'),
      output: {
        format: 'es',
        entryFileNames: '[name].mjs',
        chunkFileNames: 'chunks/[name]-[hash].mjs',
      },
    },
  },
  ssr: {
    noExternal: ['jszip', '@xmldom/xmldom'],
  },
});
