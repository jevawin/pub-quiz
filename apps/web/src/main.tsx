import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

// Home-screen app mode: the bottom bar sits on the iPhone home indicator, so lift it (index.css .standalone).
// Without viewport-fit=cover, env(safe-area-inset-bottom) is 0, so this can't rely on it.
try {
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone || window.matchMedia('(display-mode: standalone)').matches) {
    document.documentElement.classList.add('standalone');
  }
} catch { /* ignore */ }

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
