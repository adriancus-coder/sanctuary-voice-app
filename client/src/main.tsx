/**
 * Client entrypoint. Self-hosts the two typefaces, loads the design tokens and
 * base styles, and mounts an app by path:
 *   - /design            → the design-system style guide (both worlds);
 *   - /team…             → the team app (sign-in, operator, settings; light);
 *   - /<church>/line-out… → the line-out page for the mixer (dark);
 *   - everything else     → the listener app (the permanent /<church-slug>
 *                           address), which reads the slug from the path.
 */
import '@fontsource-variable/golos-text';
import '@fontsource-variable/literata';
import './styles/tokens.css';
import './styles/global.css';
import './styles/components.css';
import './design/design-guide.css';
import './listener/listener.css';
import './team/team.css';
import './lineout/lineout.css';

import { render } from 'preact';
import { DesignGuide } from './design/DesignGuide.tsx';
import { ListenerApp } from './listener/ListenerApp.tsx';
import { TeamApp } from './team/TeamApp.tsx';
import { LineOut } from './lineout/LineOut.tsx';

const root = document.getElementById('app');
if (root) {
  const path = location.pathname;
  if (path.startsWith('/design')) {
    render(<DesignGuide />, root);
  } else if (path === '/team' || path.startsWith('/team/')) {
    // The team world is light.
    document.documentElement.dataset['theme'] = 'light';
    render(<TeamApp />, root);
  } else if (path.split('/').filter(Boolean)[1] === 'line-out') {
    document.documentElement.dataset['theme'] = 'dark';
    render(<LineOut />, root);
  } else {
    // The listener world is dark; the screen stays on in the room.
    document.documentElement.dataset['theme'] = 'dark';
    render(<ListenerApp />, root);
  }
}
