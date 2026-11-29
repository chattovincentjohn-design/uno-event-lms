import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './context/AuthContext';
import './index.css';

// A password-reset email lands on /?reset=1&code=... ; send it to the reset page.
if (new URLSearchParams(window.location.search).get('reset') === '1' && !window.location.hash.startsWith('#/reset-password')) {
  window.location.hash = '#/reset-password';
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </HashRouter>
  </StrictMode>,
);
