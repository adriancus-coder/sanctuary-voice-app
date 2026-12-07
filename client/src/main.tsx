/**
 * Client entrypoint. Self-hosts the two typefaces, loads the design tokens and
 * base styles, and mounts an app by path:
 *   - /design            → the design-system style guide (both worlds);
 *   - everything else     → the listener app (the permanent /<church-slug>
 *                           address), which reads the slug from the path.
 * The team app (sign-in, operator, settings) mounts here in a later stage.
 */
import '@fontsource-variable/golos-text';
import '@fontsource-variable/literata';
import './styles/tokens.css';
import './styles/global.css';
import './styles/components.css';
import './design/design-guide.css';
import './listener/listener.css';

import { render } from 'preact';
import { DesignGuide } from './design/DesignGuide.tsx';
import { ListenerApp } from './listener/ListenerApp.tsx';

const root = document.getElementById('app');
if (root) {
  if (location.pathname.startsWith('/design')) {
    render(<DesignGuide />, root);
  } else {
    // The listener world is dark; the screen stays on in the room.
    document.documentElement.dataset['theme'] = 'dark';
    render(<ListenerApp />, root);
  }
}
