import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { precompress } from './precompressPlugin';
import { seo } from './seoPlugin';

export default defineConfig({
  plugins: [react(), seo(), precompress()],
  optimizeDeps: {
    exclude: ['@dalat/protocol'],
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: ['index.html', 'san-may-da-lat.html'],
      output: {
        // The landing screen must not pull in three.js: keep React, the 3D stack and the network client apart
        manualChunks(id) {
          if (id.includes('vite/preload-helper')) return 'react';
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler|lucide-react)\//.test(id)) return 'react';
          if (/node_modules\/(three\/examples)\//.test(id)) return undefined;
          if (/node_modules\/(three|three-mesh-bvh|meshoptimizer)\//.test(id)) return 'three-core';
          if (/node_modules\/(@colyseus|zustand)\//.test(id)) return 'multiplayer';
          return undefined;
        },
      },
    },
  },
});
