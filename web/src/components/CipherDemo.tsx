import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { prefersReducedMotion } from '../lib/motion';

const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Живая демонстрация на главной: настоящее AES-256-GCM в браузере (WebCrypto).
 * Ключ создаётся на странице и никуда не отправляется — показываем, что видит сервер.
 * Реальные обращения шифруются X25519 (libsodium), но принцип для посетителя тот же.
 */
export function CipherDemo() {
  const { t } = useI18n();
  const [text, setText] = useState(t.demo_sample);
  const [cipher, setCipher] = useState('');
  const [shown, setShown] = useState('');
  const key = useRef<CryptoKey | null>(null);

  useEffect(() => { setText(t.demo_sample); }, [t.demo_sample]);

  useEffect(() => {
    let cancelled = false;
    const id = setTimeout(async () => {
      if (!key.current) key.current = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key.current, new TextEncoder().encode(text)));
      const all = new Uint8Array(iv.length + ct.length);
      all.set(iv);
      all.set(ct, iv.length);
      let bin = '';
      all.forEach((b) => { bin += String.fromCharCode(b); });
      if (!cancelled) setCipher(btoa(bin));
    }, 90);
    return () => { cancelled = true; clearTimeout(id); };
  }, [text]);

  // короткая «перетасовка» символов при каждом изменении
  useEffect(() => {
    if (prefersReducedMotion()) { setShown(cipher); return; }
    let frame = 0;
    const id = setInterval(() => {
      frame++;
      if (frame >= 6) { setShown(cipher); clearInterval(id); return; }
      setShown(cipher.split('').map((c, i) => (Math.random() < 0.5 - frame * 0.08 && i % 2 === frame % 2 ? GLYPHS[(Math.random() * 64) | 0] : c)).join(''));
    }, 35);
    return () => clearInterval(id);
  }, [cipher]);

  return (
    <div className="demo">
      <label className="demo-pane">
        <span className="demo-lbl">{t.demo_you}</span>
        <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 400))} rows={6} spellCheck={false} />
      </label>
      <div className="demo-arrow" aria-hidden="true">
        <svg viewBox="0 0 64 24" width="64" height="24"><path d="M2 12h54M46 3l10 9-10 9" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
      </div>
      <div className="demo-pane">
        <span className="demo-lbl">{t.demo_server}</span>
        <output className="demo-cipher" aria-live="off">{shown}</output>
      </div>
      <p className="demo-note">{t.demo_note}</p>
    </div>
  );
}
