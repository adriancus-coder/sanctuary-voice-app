import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pickFrontLocale, renderFrontPage } from './src/lib/front-page.ts';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * In development the front page is at /front.html (the server that answers `/`
 * with it runs only on the built client). This fills its template the way the
 * server does, in the language of `?lang=`.
 */
function frontPageInDevelopment(): Plugin {
  return {
    name: 'sv-front-page',
    apply: 'serve',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (!ctx.path.startsWith('/front.html')) return html;
        const asked = new URL(ctx.originalUrl ?? ctx.path, 'http://localhost').searchParams.get('lang') ?? undefined;
        return renderFrontPage(html, { locale: pickFrontLocale(asked, undefined), baseUrl: 'http://localhost:5173', contactEmail: null });
      },
    },
  };
}

/**
 * The web client build. Its root is `client/`; the production bundle is written
 * to `client/dist` and served by the Fastify service (and wrapped by Capacitor
 * in Stage 7). In development the dev server proxies the API and realtime
 * channel to the running Fastify server so the client talks to a real backend.
 */
export default defineConfig({
  root: 'client',
  plugins: [preact(), frontPageInDevelopment()],
  // The client reports its own version in listener diagnostics.
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Maps are written for debugging but not referenced from the bundle; the server never serves them.
    sourcemap: 'hidden',
    // Two pages: the app's shell, and the front page with its own script and styles.
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('./client/index.html', import.meta.url)),
        front: fileURLToPath(new URL('./client/front.html', import.meta.url)),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true, ws: true },
      '/health': 'http://localhost:8080',
      // The church-account sign-in (OpenID Connect redirects and the back-channel logout).
      '/auth': { target: 'http://localhost:8080', changeOrigin: true },
    },
  },
});
