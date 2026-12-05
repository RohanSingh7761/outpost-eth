import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/press-start-2p';
import '@fontsource/pixelify-sans';
import '@fontsource/vt323';
import './styles/tokens.css';
import './styles/pixel.css';
import { App } from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
