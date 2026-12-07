/**
 * Client entrypoint. Self-hosts the two typefaces, loads the design tokens and
 * base styles, and mounts the app. Until the listener and team screens land
 * (Stages 4–6) the entry renders the design-system style guide so the tokens
 * and components are reviewable in the browser.
 */
import '@fontsource-variable/golos-text';
import '@fontsource-variable/literata';
import './styles/tokens.css';
import './styles/global.css';
import './styles/components.css';
import './design/design-guide.css';

import { render } from 'preact';
import { DesignGuide } from './design/DesignGuide.tsx';

const root = document.getElementById('app');
if (root) render(<DesignGuide />, root);
