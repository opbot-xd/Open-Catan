import React from 'react';
import ReactDOM from 'react-dom/client';
import { SHARED_VERSION } from '@catan/shared';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div style={{ padding: 24, fontFamily: 'sans-serif' }}>
      Private Catan Client Skeleton (shared v{SHARED_VERSION})
    </div>
  </React.StrictMode>,
);
