import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

/**
 * The web client build. Its root is `client/`; the production bundle is written
 * to `client/dist` and served by the Fastify service (and wrapped by Capacitor
 * in Stage 7). In development the dev server proxies the API and realtime
 * channel to the running Fastify server so the client talks to a real backend.
 */
export default defineConfig({
  root: 'client',
  plugins: [preact()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true, ws: true },
      '/health': 'http://localhost:8080',
    },
  },
});
