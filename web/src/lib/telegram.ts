/*
 * Telegram Mini App без загрузки SDK с telegram.org (ADR-0006): платформа передаёт данные запуска
 * в адресе (#tgWebAppData=…), а события отправляются по документированному протоколу Mini Apps
 * (TelegramWebviewProxy / postMessage). Так ни одна страница NAMYS не обращается к стороннему CDN.
 * initData используется только для включения уведомлений и не сохраняется.
 */
const hash = new URLSearchParams(location.hash.slice(1));
const launchedInTelegram = hash.has('tgWebAppData') || hash.has('tgWebAppPlatform');
const initData = hash.get('tgWebAppData') ?? '';

function postEvent(type: string, data: unknown = {}) {
  const w = window as any;
  try {
    if (w.TelegramWebviewProxy?.postEvent) w.TelegramWebviewProxy.postEvent(type, JSON.stringify(data));
    else if (w.external?.notify) w.external.notify(JSON.stringify({ eventType: type, eventData: data }));
    else if (window.parent !== window) window.parent.postMessage(JSON.stringify({ eventType: type, eventData: data }), 'https://web.telegram.org');
  } catch { /* вне Telegram — ничего не делаем */ }
}

export const isTelegram = () => launchedInTelegram;
export const telegramInitData = () => initData;

export function initTelegram() {
  if (!launchedInTelegram) return;
  // убираем данные запуска из адресной строки, чтобы они не попали в историю и скриншоты
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* noop */ }
  postEvent('web_app_ready');
  postEvent('web_app_expand');
  try {
    const theme = JSON.parse(hash.get('tgWebAppThemeParams') ?? '{}');
    if (theme.bg_color && /^#0|^#1|^#2/.test(theme.bg_color)) document.documentElement.setAttribute('data-theme', 'dark');
  } catch { /* noop */ }
  document.documentElement.classList.add('in-telegram');
}

export function openExternal(url: string) {
  if (launchedInTelegram) postEvent('web_app_open_link', { url });
  else window.open(url, '_blank', 'noopener,noreferrer');
}
