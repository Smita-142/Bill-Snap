
import React from 'react';
import ReactDOM from 'react-dom/client';
import flagsmith from '@flagsmith/flagsmith';
import { FlagsmithProvider } from '@flagsmith/flagsmith/react';

import './index.css';
import App from './App';
import reportWebVitals from './reportWebVitals';

const root = ReactDOM.createRoot(document.getElementById('root'));

root.render(
  <React.StrictMode>
    <FlagsmithProvider
      flagsmith={flagsmith}
      options={{
        environmentID: process.env.REACT_APP_FLAGSMITH_ENVIRONMENT_ID,
        enableEvents: true,
        enableAnalytics: true,
      }}
    >
      <App />
    </FlagsmithProvider>
  </React.StrictMode>
);

if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(
      `${process.env.PUBLIC_URL}/service-worker.js`
    ).catch(error =>
      console.error('Bill Snap service worker registration failed', error)
    );
  });
}

reportWebVitals();
