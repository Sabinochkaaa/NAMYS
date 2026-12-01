import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/golos-text/400.css';
import '@fontsource/golos-text/500.css';
import '@fontsource/golos-text/600.css';
import '@fontsource/golos-text/700.css';
import '@fontsource/golos-text/800.css';
import '@fontsource/cormorant-garamond/cyrillic-ext-500.css';
import '@fontsource/cormorant-garamond/cyrillic-ext-600.css';
import '@fontsource/cormorant-garamond/cyrillic-500.css';
import '@fontsource/cormorant-garamond/cyrillic-600.css';
import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-600.css';
import './styles.css';
import { initTelegram } from './lib/telegram';
import App from './App';

// Внутри Telegram сначала подключаем WebApp SDK (он читает initData из адреса), затем рендерим
initTelegram().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
