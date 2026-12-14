import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// The shared styles load first, so that each screen's own styles come after them and win.
import './styles/tokens.css';
import './styles/base.css';
import App from './App';
import { installDropGuard } from './platform/dropGuard';
import { recordError } from './platform/errorLog';
import { messageOf } from './features/common/useDiagnostics';

// Every uncaught error and unhandled rejection is kept for the diagnostics screen: a phone has no
// console to read them in.
window.addEventListener('error', (event) => {
  recordError(`Unexpected error: ${event.message || messageOf(event.error)}`);
});
window.addEventListener('unhandledrejection', (event) => {
  recordError(`Unexpected error: ${messageOf(event.reason)}`);
});

// A file or link dropped anywhere must not replace the app, on any screen.
installDropGuard();

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root element');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
