import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import '@fontsource/noto-sans-bengali/400.css';
import '@fontsource/noto-sans-bengali/500.css';
import '@fontsource/noto-sans-bengali/600.css';
import './styles/tokens.css';
import './styles/base.css';
import { captureInstallPrompt } from './lib/installPrompt';
import { installKeyboardInset } from './lib/keyboardInset';
import { registerServiceWorker } from './lib/swUpdate';

// R07: keep the browser's install prompt for the Help page's Install button.
captureInstallPrompt(window);

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element missing');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// T126: keep the composer above the on-screen keyboard where the browser does not resize the layout.
installKeyboardInset(window);

if (import.meta.env.PROD) registerServiceWorker();
