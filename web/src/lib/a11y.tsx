import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { onWipe } from './memory';

/*
 * Режим доступности: крупный текст, высокий контраст, без анимаций, озвучка, простой язык.
 * По умолчанию настройки живут только в памяти вкладки (как и всё на NAMYS). Сохранить на устройстве —
 * только по явной галочке пользователя, с предупреждением, что это след посещения; «Быстрый выход» его стирает.
 */
export type A11y = { big: boolean; contrast: boolean; calm: boolean; read: boolean; simple: boolean };
const KEY = 'namys-a11y';
const OFF: A11y = { big: false, contrast: false, calm: false, read: false, simple: false };

function load(): { prefs: A11y; remember: boolean } {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { prefs: { ...OFF, ...JSON.parse(raw) }, remember: true };
  } catch { /* storage недоступен (Telegram, приватный режим) */ }
  return { prefs: OFF, remember: false };
}

const Ctx = createContext<{
  prefs: A11y; set: (p: Partial<A11y>) => void; reset: () => void; remember: boolean; setRemember: (v: boolean) => void; any: boolean;
}>({ prefs: OFF, set: () => {}, reset: () => {}, remember: false, setRemember: () => {}, any: false });

export function A11yProvider({ children }: { children: ReactNode }) {
  const [{ prefs, remember }, setState] = useState(load);
  const set = useCallback((p: Partial<A11y>) => setState((s) => ({ ...s, prefs: { ...s.prefs, ...p } })), []);
  const reset = useCallback(() => { stopSpeech(); setState((s) => ({ ...s, prefs: OFF })); }, []);
  const setRemember = useCallback((v: boolean) => setState((s) => ({ ...s, remember: v })), []);

  useEffect(() => {
    const c = document.documentElement.classList;
    c.toggle('a11y-big', prefs.big);
    c.toggle('a11y-contrast', prefs.contrast);
    c.toggle('a11y-calm', prefs.calm);
    c.toggle('a11y-simple', prefs.simple);
    try {
      if (remember) localStorage.setItem(KEY, JSON.stringify(prefs));
      else localStorage.removeItem(KEY);
    } catch { /* noop */ }
  }, [prefs, remember]);

  useEffect(() => onWipe(() => { try { localStorage.removeItem(KEY); } catch { /* noop */ } stopSpeech(); }), []);

  const any = Object.values(prefs).some(Boolean);
  return <Ctx.Provider value={{ prefs, set, reset, remember, setRemember, any }}>{children}</Ctx.Provider>;
}

export const useA11y = () => useContext(Ctx);

/* ---------------- озвучка: Web Speech API, синтез локально в браузере ---------------- */
export const speechSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

function pickVoice(lang: 'kk' | 'ru') {
  const voices = speechSynthesis.getVoices();
  const by = (p: string) => voices.find((v) => v.lang.toLowerCase().startsWith(p) && v.localService) ?? voices.find((v) => v.lang.toLowerCase().startsWith(p));
  return lang === 'kk' ? by('kk') ?? by('ru') : by('ru');
}

/** Делим на фразы: длинные высказывания некоторые браузеры обрывают через ~15 с */
function chunks(text: string) {
  const parts = text.replace(/\s+/g, ' ').match(/[^.!?…:;]+[.!?…:;]*/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + p).length > 220 && cur) { out.push(cur.trim()); cur = ''; }
    cur += p;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function speak(text: string, lang: 'kk' | 'ru', opts: { rate?: number; onEnd?: () => void } = {}) {
  if (!speechSupported()) return false;
  speechSynthesis.cancel();
  const voice = pickVoice(lang);
  const list = chunks(text);
  list.forEach((c, i) => {
    const u = new SpeechSynthesisUtterance(c);
    u.lang = voice?.lang ?? (lang === 'kk' ? 'kk-KZ' : 'ru-RU');
    if (voice) u.voice = voice;
    u.rate = opts.rate ?? 0.95;
    if (i === list.length - 1) u.onend = () => opts.onEnd?.();
    speechSynthesis.speak(u);
  });
  return true;
}

export function stopSpeech() { try { if (speechSupported()) speechSynthesis.cancel(); } catch { /* noop */ } }

/** Текст страницы для чтения: основное содержимое без скрытых и служебных элементов */
export function readableText(root: Element) {
  const clone = root.cloneNode(true) as Element;
  clone.querySelectorAll('[aria-hidden="true"], script, style, canvas, video, svg, button, input, select, textarea, .sr-only, [data-noread]').forEach((n) => n.remove());
  return (clone as HTMLElement).innerText ?? clone.textContent ?? '';
}

/** Код по буквам: «N M S — D E M A …» с паузами между группами */
export function spellOut(code: string, lang: 'kk' | 'ru') {
  const map: Record<string, string> = lang === 'kk'
    ? { '-': ', сызықша, ' }
    : { '-': ', дефис, ' };
  const s = code.toUpperCase().split('').map((ch) => map[ch] ?? (/[0-9]/.test(ch) ? ` ${ch} ` : ` ${ch}. `)).join('');
  return speak(s, lang, { rate: 0.7 });
}
