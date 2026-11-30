import React from 'react';
import ReactDOM from 'react-dom/client';
import { Route } from './routes/index';

const App = (Route as any).options?.component || (() => null);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
