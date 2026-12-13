import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * The web client build. Its root is `client/`; the production bundle is written
 * to `client/dist` and served by the Fastify service (and wrapped by Capacitor
 * in Stage 7). In development the dev server proxies the API and realtime
 * channel to the running Fastify server so the client talks to a real backend.
 */
export default defineConfig({
  root: 'client',
  plugins: [preact()],
  // The client reports its own version in listener diagnostics.
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Maps are written for debugging but not referenced from the bundle; the server never serves them.
    sourcemap: 'hidden',
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true, ws: true },
      '/health': 'http://localhost:8080',
    },
  },
});
