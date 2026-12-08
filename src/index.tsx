if (import.meta.env.DEV) {
  import("react-grab");
}

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './styles/global.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary fallbackMessage="Ocorreu um erro inesperado na aplicação. Tente recarregar a página.">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);