import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';
import { readableText, speak, speechSupported, stopSpeech, useA11y, type A11y } from '../lib/a11y';

/* Одна кнопка «Доступность» в шапке → панель с двумя быстрыми режимами и отдельными переключателями. */
export function A11yButton() {
  const { t } = useI18n();
  const { prefs, set, reset, remember, setRemember, any } = useA11y();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const A = t.a11y;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('keydown', onKey); addEventListener('pointerdown', onDown);
    wrap.current?.querySelector<HTMLElement>('.a11y-panel button')?.focus();
    return () => { removeEventListener('keydown', onKey); removeEventListener('pointerdown', onDown); };
  }, [open]);

  const seeOn = prefs.big && prefs.contrast && prefs.read;
  const toggle = (k: keyof A11y) => set({ [k]: !prefs[k] });
  const rows: [keyof A11y, string][] = [['big', A.big], ['contrast', A.contrast], ['calm', A.calm], ['read', A.read], ['simple', A.simple]];

  return (
    <div className="a11y-wrap" ref={wrap}>
      <button ref={btn} type="button" className={`a11y-btn${any ? ' on' : ''}`} aria-expanded={open} aria-controls="a11y-panel" onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="12" cy="4.5" r="2" fill="currentColor" /><path d="M4 8.5c2.6.7 5.3 1 8 1s5.4-.3 8-1M12 9.5V14m0 0-3.2 7M12 14l3.2 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span>{A.button}</span>
      </button>
      {open && (
        <div className="a11y-panel" id="a11y-panel" role="dialog" aria-modal="false" aria-labelledby="a11y-title">
          <div className="a11y-head">
            <h2 id="a11y-title">{A.title}</h2>
            <button type="button" className="a11y-x" onClick={() => { setOpen(false); btn.current?.focus(); }} aria-label={A.close}>×</button>
          </div>
          <div className="a11y-presets" role="group" aria-label={A.presetsLabel}>
            <button type="button" aria-pressed={seeOn} onClick={() => set(seeOn ? { big: false, contrast: false, read: false } : { big: true, contrast: true, read: true, calm: true })}>
              <b>{A.see}</b><span>{A.seeHint}</span>
            </button>
            <button type="button" aria-pressed={prefs.simple} onClick={() => set({ simple: !prefs.simple })}>
              <b>{A.hear}</b><span>{A.hearHint}</span>
            </button>
          </div>
          <ul className="a11y-list">
            {rows.map(([k, label]) => (
              <li key={k}>
                <button type="button" role="switch" aria-checked={prefs[k]} onClick={() => toggle(k)}>
                  <span>{label}</span><i aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          {prefs.read && <p className="a11y-note">{speechSupported() ? A.voiceNote : A.noVoice}</p>}
          <label className="check a11y-remember">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>{A.remember}<small>{A.rememberHint}</small></span>
          </label>
          <button type="button" className="linkbtn" onClick={reset}>{A.reset}</button>
        </div>
      )}
    </div>
  );
}

/* Плавающая панель озвучки: читает выделенный текст, а если ничего не выделено — основное содержимое страницы */
export function ReadBar() {
  const { t, lang } = useI18n();
  const { prefs } = useA11y();
  const [state, setState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const { pathname } = useLocation();
  useEffect(() => { stopSpeech(); setState('idle'); }, [pathname, lang]);
  useEffect(() => () => stopSpeech(), []);
  if (!prefs.read) return null;
  const A = t.a11y;
  if (!speechSupported()) return <div className="readbar" role="status">{A.noVoice}</div>;

  const play = () => {
    const sel = getSelection()?.toString().trim();
    const main = document.getElementById('main');
    const text = sel || (main ? readableText(main) : '');
    if (!text) return;
    speak(text, lang, { onEnd: () => setState('idle') });
    setState('playing');
  };
  return (
    <div className="readbar" role="region" aria-label={A.read}>
      {state === 'idle' && <button type="button" className="btn primary small" onClick={play}>▶ {A.readPage}</button>}
      {state === 'playing' && <button type="button" className="btn primary small" onClick={() => { speechSynthesis.pause(); setState('paused'); }}>❚❚ {A.pause}</button>}
      {state === 'paused' && <button type="button" className="btn primary small" onClick={() => { speechSynthesis.resume(); setState('playing'); }}>▶ {A.resume}</button>}
      {state !== 'idle' && <button type="button" className="btn ghost small" onClick={() => { stopSpeech(); setState('idle'); }}>■ {A.stop}</button>}
      <span className="readbar-hint">{A.readSel}: {lang === 'kk' ? 'мәтінді белгілеп, басыңыз' : 'выделите текст и нажмите'}</span>
    </div>
  );
}

/* «Простой язык»: четыре шага с пиктограммами (показываются, когда режим включён) */
const ICONS: Record<string, string> = {
  write: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4',
  files: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  key: 'M8 15a4 4 0 1 1 3.5-6H21v3h-2v2h-3v-2h-4.5A4 4 0 0 1 8 15zM7 11h.01',
  chat: 'M4 5h16v11H9l-5 4z M8 9h8M8 12h5',
};
export function SimpleSteps({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const { prefs } = useA11y();
  if (!prefs.simple) return null;
  const S = t.simple;
  return (
    <section className={`simple${compact ? ' compact' : ''}`} aria-labelledby="simple-title">
      <h2 id="simple-title">{S.title}</h2>
      <ol>
        {S.steps.map(([ic, h, p]) => (
          <li key={h}>
            <svg viewBox="0 0 24 24" width="44" height="44" aria-hidden="true" focusable="false"><path d={ICONS[ic]} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <b>{h}</b><span>{p}</span>
          </li>
        ))}
      </ol>
      <p className="simple-note">{S.noName}</p>
    </section>
  );
}
