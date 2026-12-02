import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';
import { readableText, speak, speechSupported, stopSpeech, useA11y } from '../lib/a11y';

/*
 * Две кнопки прямо в шапке, одно нажатие — и всё включено. Без панелей и настроек.
 * Незрячим кнопки не нужны: сайт целиком работает с экранным чтецом (VoiceOver, TalkBack, NVDA).
 */
export function A11yToggles() {
  const { t } = useI18n();
  const { prefs, set } = useA11y();
  const A = t.a11y;
  const see = prefs.big && prefs.contrast;
  return (
    <div className="a11y-toggles" role="group" aria-label={A.button}>
      <button type="button" className="a11y-btn" aria-pressed={see} onClick={() => { if (see) stopSpeech(); set(see ? { big: false, contrast: false, calm: false, read: false } : { big: true, contrast: true, calm: true, read: true }); }}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="12" cy="12" r="3" fill="currentColor" /></svg>
        <span>{A.see}</span>
      </button>
      <button type="button" className="a11y-btn" aria-pressed={prefs.simple} onClick={() => set({ simple: !prefs.simple })}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M7 9a5 5 0 0 1 10 0c0 3-3 3.6-3 6.5A2.5 2.5 0 0 1 9.5 18M10 9.5a2 2 0 0 1 4 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        <span>{A.hear}</span>
      </button>
    </div>
  );
}

/* Плавающая панель озвучки: читает выделенный текст, а если ничего не выделено — основное содержимое страницы */
export function ReadBar() {
  const { t, lang } = useI18n();
  const { prefs } = useA11y();
  const [state, setState] = useState<'idle' | 'playing'>('idle');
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
      {state === 'idle'
        ? <button type="button" className="btn primary" onClick={play}>▶ {A.readPage}</button>
        : <button type="button" className="btn primary" onClick={() => { stopSpeech(); setState('idle'); }}>■ {A.stop}</button>}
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
