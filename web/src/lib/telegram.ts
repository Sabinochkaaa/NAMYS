/**
 * Telegram Mini App: скрипт Telegram подгружается только если страница открыта внутри Telegram,
 * чтобы обычные посетители сайта не обращались к сторонним серверам.
 */
interface TgWebApp {
  initData: string;
  colorScheme: 'light' | 'dark';
  ready(): void;
  expand(): void;
  close(): void;
  openLink(url: string): void;
  onEvent(e: string, cb: () => void): void;
  setHeaderColor?(c: string): void;
  setBackgroundColor?(c: string): void;
}

const launchedInTelegram = /tgWebAppData|tgWebAppPlatform/.test(location.hash + location.search);
let webApp: TgWebApp | null = null;

export function isTelegram() {
  return launchedInTelegram;
}

export function tg() {
  return webApp;
}

export async function initTelegram(): Promise<void> {
  if (!launchedInTelegram) return;
  await new Promise<void>((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-web-app.js';
    s.onload = () => resolve();
    s.onerror = () => resolve();
    document.head.appendChild(s);
  });
  webApp = (window as any).Telegram?.WebApp ?? null;
  if (!webApp) return;
  webApp.ready();
  webApp.expand();
  const apply = () => document.documentElement.setAttribute('data-theme', webApp!.colorScheme);
  apply();
  webApp.onEvent('themeChanged', apply);
  document.documentElement.classList.add('in-telegram');
}
