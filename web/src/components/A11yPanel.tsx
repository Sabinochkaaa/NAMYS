import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { readableText, speak, speechSupported, stopSpeech, useA11y } from '../lib/a11y';
import { primeAudio } from '../lib/voice';

/*
 * Маленький значок доступности в шапке → компактное меню из двух пунктов:
 *  • «Озвучивать при наведении» — наводите мышь (или переходите Tab) на текст, и он читается вслух;
 *  • «Крупно и контрастно» — для тех, кто плохо видит.
 * Озвучка — синтез речи браузера на устройстве, текст никуда не отправляется. Ничего не сохраняется.
 */
export function A11yMenu() {
  const { t } = useI18n();
  const { prefs, set } = useA11y();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const A = t.a11y;
  const vision = prefs.big && prefs.contrast;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('keydown', onKey); addEventListener('pointerdown', onDown);
    return () => { removeEventListener('keydown', onKey); removeEventListener('pointerdown', onDown); };
  }, [open]);

  return (
    <div className="a11y-wrap" ref={wrap}>
      <button ref={btn} type="button" className={`a11y-ico${prefs.read || vision || prefs.voice ? ' on' : ''}`} aria-label={A.button} title={A.button} aria-expanded={open} aria-controls="a11y-menu" onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="12" cy="4.5" r="2" fill="currentColor" /><path d="M4 8.5c2.6.7 5.3 1 8 1s5.4-.3 8-1M12 9.5V14m0 0-3.2 7M12 14l3.2 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="a11y-menu" id="a11y-menu" role="group" aria-label={A.button}>
          <button type="button" role="switch" aria-checked={prefs.read} onClick={() => { if (prefs.read) stopSpeech(); set({ read: !prefs.read }); }}>
            <span><b>{A.read}</b><small>{speechSupported() ? A.readHint : A.noVoice}</small></span><i aria-hidden="true" />
          </button>
          <button type="button" role="switch" aria-checked={prefs.voice} onClick={() => { if (!prefs.voice) { primeAudio(); speechSupported() && speechSynthesis.speak(new SpeechSynthesisUtterance('')); } set({ voice: !prefs.voice, read: false }); setOpen(false); }}>
            <span><b>{A.voice}</b><small>{A.voiceHint}</small></span><i aria-hidden="true" />
          </button>
          <button type="button" role="switch" aria-checked={vision} onClick={() => set(vision ? { big: false, contrast: false, calm: false } : { big: true, contrast: true, calm: true })}>
            <span><b>{A.vision}</b><small>{A.visionHint}</small></span><i aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

/* Озвучка при наведении: мышь задержалась на тексте ~0,3 с или элемент получил фокус с клавиатуры → читаем его */
const READABLE = 'h1,h2,h3,h4,p,li,dt,dd,a,button,label,legend,summary,figcaption,th,td,blockquote,.notice,.hint,.field-error,[role="status"],[role="alert"]';
function textOf(el: Element): string {
  const h = el as HTMLElement;
  const aria = h.getAttribute('aria-label');
  if (aria) return aria;
  if (h instanceof HTMLInputElement || h instanceof HTMLTextAreaElement || h instanceof HTMLSelectElement) {
    const id = h.id && document.querySelector(`label[for="${h.id}"]`);
    return (id ? (id as HTMLElement).innerText : '') || h.getAttribute('placeholder') || '';
  }
  return readableText(h).trim().slice(0, 700);
}

export function HoverReader() {
  const { lang } = useI18n();
  const { prefs } = useA11y();
  useEffect(() => {
    if (!prefs.read || !speechSupported()) return;
    let timer = 0;
    let current: Element | null = null;
    const say = (el: Element | null) => {
      if (!el || el === current) return;
      const text = textOf(el);
      if (!text) return;
      current?.classList.remove('a11y-reading');
      current = el;
      el.classList.add('a11y-reading');
      speak(text, lang, { onEnd: () => { el.classList.remove('a11y-reading'); if (current === el) current = null; } });
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const el = (e.target as Element).closest?.(READABLE);
      clearTimeout(timer);
      if (el && !el.closest('[aria-hidden="true"]')) timer = window.setTimeout(() => say(el), 300);
    };
    const focus = (e: FocusEvent) => {
      const el = e.target as Element;
      if (el.matches?.('input,textarea,select,a,button,summary,[tabindex]')) say(el);
    };
    addEventListener('pointerover', over, { passive: true });
    addEventListener('focusin', focus);
    return () => {
      clearTimeout(timer); stopSpeech(); current?.classList.remove('a11y-reading');
      removeEventListener('pointerover', over); removeEventListener('focusin', focus);
    };
  }, [prefs.read, lang]);
  return null;
}
