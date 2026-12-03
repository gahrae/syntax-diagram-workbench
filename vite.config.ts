import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the build works from any path (GitHub Pages project sites, subfolders, etc.)
  base: './',
  build: {
    // CodeMirror is most of the download. It goes in a file of its own so that it stays cached when the
    // app changes. Importers and exporters are loaded only when first used (see main.ts).
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (/node_modules\/(@codemirror|@lezer|style-mod|w3c-keyname|crelt)\//.test(id)) return 'codemirror';
        },
      },
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
  },
} as any);
