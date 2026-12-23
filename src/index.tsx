if (import.meta.env.DEV) {
  import("react-grab");
}

// Recuperação automática caso um novo deploy invalide chunks cacheados no navegador
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    const key = 'hsc_chunk_reload_ts';
    const lastReload = Number(sessionStorage.getItem(key) || '0');
    if (Date.now() - lastReload > 15000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './styles/global.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}
document.documentElement.dataset.hscApp = 'hsc-portal';

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary fallbackMessage="Ocorreu um erro inesperado na aplicação. Tente recarregar a página.">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);