/* global self, caches, Request, Response, URL, fetch */
/*
 * Sanctuary Voice service worker: keeps the app's own files so the page opens
 * at once (and opens at all without a network, to say so in its own words).
 * It never keeps or answers anything live: the API, the realtime channel and
 * audio always go to the network.
 *
 * The same file runs on the main site and on the team's own host
 * (app.sanctuaryvoice.com). A worker and its cache belong to one host, and only
 * a page that host itself answered (no redirect to the other host) is kept as
 * its shell, so neither host ever shows the other's pages.
 */
const CACHE = 'sv-shell-v3';
const SHELL = '/index.html';

/** A page this host answered itself: not a move to another address or host. */
function ownPage(response) {
  if (!response.ok || response.redirected || response.type !== 'basic') return false;
  try {
    return new URL(response.url).origin === self.location.origin;
  } catch {
    return false;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(SHELL, { cache: 'reload' })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname === '/health' || url.pathname.startsWith('/.well-known/')) return;

  // The front page at `/` is not the app's shell: it is never kept in the shell's
  // place. Without a network the kept shell answers there too, and takes an
  // installed app to its church.
  if (request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(fetch(request).catch(() => caches.match(SHELL).then((kept) => kept ?? Response.error())));
    return;
  }

  // The worship app's translation panel: always the network's copy (it carries its own framing
  // permission and a one-time code), never kept as the shell.
  if (request.mode === 'navigate' && url.pathname.endsWith('/worship-panel')) return;

  // A page: the network's copy when there is one (so a new version shows at once), else the kept shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (ownPage(response)) {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put(SHELL, copy));
          }
          return response;
        })
        .catch(() => caches.match(SHELL).then((kept) => kept ?? Response.error())),
    );
    return;
  }

  // Built files carry a content hash in their name, so a kept copy is never stale.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(request).then(
        (kept) =>
          kept ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              void caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});

// "Tell me when it starts": the server's notice, already in the person's language.
self.addEventListener('push', (event) => {
  let notice = {};
  try {
    notice = event.data ? event.data.json() : {};
  } catch {
    /* shown with the app's name alone: a push that shows nothing costs the phone's permission */
  }
  event.waitUntil(
    self.registration.showNotification(notice.title || 'Sanctuary Voice', {
      body: notice.body || '',
      icon: notice.icon || '/icons/icon-192.png',
      tag: `start:${notice.url || ''}`,
      data: { url: notice.url || '/' },
    }),
  );
});

// A tap brings the church's page back, or opens it.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).pathname === target.pathname);
      return open ? open.focus() : self.clients.openWindow(target.href);
    }),
  );
});
