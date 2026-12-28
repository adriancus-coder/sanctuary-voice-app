/**
 * Client entrypoint. Self-hosts the two typefaces, loads the design tokens and
 * base styles, and mounts an app by path. Each app (with its own styles) is a
 * separate chunk loaded only on its own pages, so a listener's phone never
 * downloads the team pages, the line-out page or the style guide:
 *   - /design            → the design-system style guide (both worlds);
 *   - /team…             → the team app (sign-in, operator, settings; light);
 *                           /team/worship-panel is the Live panel framed by
 *                           the worship app (WorshipPanel.tsx);
 *                           on its own host (TEAM_ORIGIN) the team app is at
 *                           the root, and the server marks those pages;
 *   - /<church>/line-out… → the line-out page for the mixer (dark);
 *   - everything else     → the listener app (the permanent /<church-slug>
 *                           address), which reads the slug from the path.
 *
 * The front page at `/` is not one of them: the server answers `/` with its
 * own page (client/front.html), which loads none of this. This file still
 * handles `/` for the cases where the shell is what arrives there: the
 * development server, and a phone with no network (the service worker's kept
 * copy). `/listen` is the listener app with no church.
 */
import '@fontsource-variable/golos-text';
import '@fontsource-variable/literata';
import './styles/tokens.css';
import './styles/global.css';
import './styles/components.css';

import { render } from 'preact';
import { lastChurch } from './listener/device.ts';
import { watchInstall } from './listener/install.ts';
import { servedAtTeamRoot, setTeamBase, teamPageOf } from './team/base.ts';

/**
 * Installed from a church's address, the app must open at that address: each
 * church has its own manifest (name and start address). The team pages keep
 * the default one, which starts at /team (on the team's own host the server
 * answers with the team's manifest, which starts at its root).
 */
function setChurchManifest(slug: string): void {
  // The server already names it (routes/church-shell.ts); this covers development and the kept shell of another page.
  const link = document.querySelector('link[rel="manifest"]');
  const href = `/api/churches/${encodeURIComponent(slug)}/manifest.webmanifest`;
  if (link !== null && link.getAttribute('href') !== href) link.setAttribute('href', href);
}

// The service worker keeps the app's own files so it opens at once; production builds only.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

const root = document.getElementById('app');
if (root) {
  const path = location.pathname;
  const [first = ''] = path.split('/').filter(Boolean);
  const atTeamRoot = servedAtTeamRoot(document);
  if (atTeamRoot || path === '/team' || path.startsWith('/team/')) {
    setTeamBase(atTeamRoot ? '' : '/team');
    if (teamPageOf(path) === '/team/worship-panel') {
      // WORSHIP-TRANSLATE-PANEL: the Live panel framed by the worship app, in its theme.
      const theme = new URLSearchParams(location.search).get('theme');
      document.documentElement.dataset['theme'] = theme === 'light' ? 'light' : 'dark';
      document.documentElement.classList.add('wp-page');
      void import('./team/WorshipPanel.tsx').then(({ WorshipPanel }) => {
        render(<WorshipPanel />, root);
      });
    } else {
      // The team world is light.
      document.documentElement.dataset['theme'] = 'light';
      void import('./team/TeamApp.tsx').then(({ TeamApp }) => {
        render(<TeamApp />, root);
      });
    }
  } else if (path.startsWith('/design')) {
    void import('./design/DesignGuide.tsx').then(({ DesignGuide }) => {
      render(<DesignGuide />, root);
    });
  } else if (path.split('/').filter(Boolean)[1] === 'line-out') {
    document.documentElement.dataset['theme'] = 'dark';
    void import('./lineout/LineOut.tsx').then(({ LineOut }) => {
      render(<LineOut />, root);
    });
  } else {
    // The listener world is dark; the screen stays on in the room.
    document.documentElement.dataset['theme'] = 'dark';
    const noChurch = first === '' || first === 'listen';
    if (!noChurch) {
      setChurchManifest(first);
      watchInstall();
    }
    // Opened without an address (the installed app's icon): go to the church this phone used last.
    const last = noChurch ? lastChurch() : null;
    if (last !== null) location.replace(`/${encodeURIComponent(last)}`);
    else
      void import('./listener/ListenerApp.tsx').then(({ ListenerApp }) => {
        render(<ListenerApp />, root);
      });
  }
}
