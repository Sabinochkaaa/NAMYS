/*
 * Состояние вкладки для «Быстрого выхода» (ТЗ v2.0, п. 7.4): черновики и данные дела живут только
 * в памяти React-компонентов. Здесь — реестр того, что нужно погасить при выходе:
 * временные object URL, активные загрузки и обработчики сброса состояния.
 */
const urls = new Set<string>();
const aborts = new Set<AbortController>();
const resets = new Set<() => void>();

export function trackUrl(url: string) { urls.add(url); return url; }
export function releaseUrl(url: string) { URL.revokeObjectURL(url); urls.delete(url); }
export function trackAbort(c: AbortController) { aborts.add(c); return () => aborts.delete(c); }
export function onWipe(fn: () => void) { resets.add(fn); return () => { resets.delete(fn); }; }

/** Нейтральная страница: заранее выбранный общеизвестный адрес без параметров, указывающих на NAMYS */
export const NEUTRAL_URL = 'https://www.google.com/search?q=%D0%BF%D0%BE%D0%B3%D0%BE%D0%B4%D0%B0';

export function wipeAll() {
  for (const c of aborts) { try { c.abort(); } catch { /* noop */ } }
  aborts.clear();
  for (const u of urls) URL.revokeObjectURL(u);
  urls.clear();
  for (const fn of resets) { try { fn(); } catch { /* noop */ } }
}

/**
 * Быстрый выход: очищает состояние приложения в памяти, отменяет загрузки, удаляет object URL
 * и заменяет текущую запись истории. Историю браузера, сеть и данные других платформ кнопка не удаляет —
 * это честно сказано в подсказке.
 */
export function quickExit() {
  wipeAll();
  try { history.replaceState(null, '', '/'); } catch { /* noop */ }
  document.title = 'New Tab';
  document.body.textContent = '';
  document.body.style.background = '#fff';
  // внутри Telegram Mini App внешние переходы могут блокироваться — закрываем мини-приложение
  const w = window as any;
  if (document.documentElement.classList.contains('in-telegram')) {
    try {
      const ev = JSON.stringify({ eventType: 'web_app_close', eventData: {} });
      if (w.TelegramWebviewProxy?.postEvent) w.TelegramWebviewProxy.postEvent('web_app_close', '{}');
      else window.parent.postMessage(ev, 'https://web.telegram.org');
    } catch { /* noop */ }
  }
  try { location.replace(NEUTRAL_URL); } catch { /* noop */ }
  // если браузер или встроенное окно запретили переход — остаёмся на пустой странице без следов NAMYS
  setTimeout(() => { try { location.replace('about:blank'); } catch { /* noop */ } }, 1500);
}
