import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  base: '/luci-static/resources/gx3000-anatel/',
  build: {
    outDir: resolve(__dirname, '../htdocs/luci-static/resources/gx3000-anatel'),
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    lib: {
      entry: resolve(__dirname, 'src/main.ts'),
      formats: ['es'],
      fileName: () => 'anatel-app.js',
    },
    rollupOptions: {
      output: {
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith('.css')) return 'anatel-app.css';
          return '[name][extname]';
        },
        chunkFileNames: '[name].js',
      },
    },
  },
});
