import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { markNonProduction } from './lib/writeGate';

// Home-screen app mode: the bottom bar sits on the iPhone home indicator, so lift it (index.css .standalone).
// Without viewport-fit=cover, env(safe-area-inset-bottom) is 0, so this can't rely on it.
try {
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone || window.matchMedia('(display-mode: standalone)').matches) {
    document.documentElement.classList.add('standalone');
  }
} catch { /* ignore */ }

// Previews/localhost: PREVIEW badge + noindex (INVARIANTS #4). No-op on the production hostnames.
markNonProduction();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
