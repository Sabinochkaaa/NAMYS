import { useEffect, useRef, useState } from 'react';

export const prefersReducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
const rnd = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)];

/**
 * Посимвольная «расшифровка»: строка проявляется из случайных знаков слева направо.
 * Используется для кода обращения и для шифротекста в демо.
 */
export function useDecode(target: string, { duration = 900, delay = 0 } = {}) {
  const [out, setOut] = useState(() => (prefersReducedMotion() ? target : target.replace(/[^\s-]/g, ' ')));
  useEffect(() => {
    if (prefersReducedMotion()) { setOut(target); return; }
    let raf = 0;
    const start = performance.now() + delay;
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / duration));
      const revealed = Math.floor(p * target.length);
      let s = '';
      for (let i = 0; i < target.length; i++) {
        const ch = target[i];
        s += i < revealed || ch === '-' || ch === ' ' ? ch : p > 0 ? rnd() : ' ';
      }
      setOut(s);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, delay]);
  return out;
}

/**
 * Обратный эффект: открытый текст постепенно превращается в шифротекст —
 * показывает, что именно уходит на сервер, пока идёт отправка.
 */
export function useEncrypting(source: string, active: boolean) {
  const [out, setOut] = useState(source);
  const ref = useRef(0);
  useEffect(() => {
    if (!active) { setOut(source); return; }
    if (prefersReducedMotion()) { setOut(source.replace(/\S/g, '•')); return; }
    const chars = source.split('');
    const order = chars.map((_, i) => i).sort(() => Math.random() - 0.5);
    let k = 0;
    const id = window.setInterval(() => {
      const step = Math.max(1, Math.ceil(chars.length / 40));
      for (let j = 0; j < step && k < order.length; j++, k++) {
        if (chars[order[k]] !== ' ' && chars[order[k]] !== '\n') chars[order[k]] = rnd();
      }
      for (let j = 0; j < 3; j++) {
        const i = order[Math.floor(Math.random() * Math.max(1, k))];
        if (i !== undefined && chars[i] !== ' ' && chars[i] !== '\n') chars[i] = rnd();
      }
      setOut(chars.join(''));
    }, 40);
    ref.current = id;
    return () => clearInterval(id);
  }, [source, active]);
  return out;
}
