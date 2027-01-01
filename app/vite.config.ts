import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2022',
    sourcemap: false,
    // maplibre-gl@^5.24.2 compiles its WebGL worker inline into a single ~1,029 KB raw
    // (~263 KB gzipped) async chunk lazy-loaded via React.lazy; scripts/check-bundle-budget.mjs
    // enforces the strict < 500 KB total gzipped JS ceiling across all production chunks.
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('node_modules/maplibre-gl')) {
            return 'vendor-maplibre';
          }
          if (
            norm.includes('node_modules/react/') ||
            norm.includes('node_modules/react-dom/') ||
            norm.includes('node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (norm.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    fileParallelism: false,
    reporters: ['verbose'],
  },
});
