import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/literata/opsz.css';
import './styles.css';
import { initTelegram } from './lib/telegram';
import App from './App';

initTelegram();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
