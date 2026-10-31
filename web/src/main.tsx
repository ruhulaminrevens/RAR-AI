import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import '@fontsource/noto-sans-bengali/400.css';
import '@fontsource/noto-sans-bengali/500.css';
import '@fontsource/noto-sans-bengali/600.css';
import '@fontsource/tiro-bangla/400.css';
import './styles/tokens.css';
import './styles/base.css';
import { registerServiceWorker } from './lib/swUpdate';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element missing');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD) registerServiceWorker();
