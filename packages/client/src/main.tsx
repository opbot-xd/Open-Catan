import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App.js';
import './styles/tabletop.css';

window.addEventListener('vite:preloadError', () => {
  const key = 'catan_chunk_reload';
  if (!sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, '1');
    window.location.reload();
  }
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
