import { useEffect, useRef, type ReactNode } from 'react';
import { prefersReducedMotion } from '../lib/motion';

/**
 * Наклон в 3D за курсором (CSS perspective, без WebGL — лёгкий для телефонов).
 * Пишет переменные --rx/--ry/--mx/--my; стили решают, что именно двигать.
 */
export function useTilt<T extends HTMLElement>(max = 10) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || matchMedia('(hover: none)').matches) return;
    let raf = 0;
    let tx = 0, ty = 0, cx = 0, cy = 0;
    const loop = () => {
      cx += (tx - cx) * 0.12;
      cy += (ty - cy) * 0.12;
      el.style.setProperty('--rx', `${(-cy * max).toFixed(2)}deg`);
      el.style.setProperty('--ry', `${(cx * max).toFixed(2)}deg`);
      el.style.setProperty('--mx', `${(cx * 50 + 50).toFixed(1)}%`);
      el.style.setProperty('--my', `${(cy * 50 + 50).toFixed(1)}%`);
      if (Math.abs(tx - cx) > 0.001 || Math.abs(ty - cy) > 0.001) raf = requestAnimationFrame(loop);
      else raf = 0;
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      tx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
      ty = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
      kick();
    };
    const leave = () => { tx = 0; ty = 0; kick(); };
    const zone = el.closest('.hero') ?? el;
    zone.addEventListener('pointermove', move as EventListener);
    zone.addEventListener('pointerleave', leave);
    return () => {
      zone.removeEventListener('pointermove', move as EventListener);
      zone.removeEventListener('pointerleave', leave);
      cancelAnimationFrame(raf);
    };
  }, [max]);
  return ref;
}

/** Объёмная монета-печать: лицевая и оборотная стороны + ребро из слоёв. */
export function SealCoin({ size = 132 }: { size?: number }) {
  const layers = Array.from({ length: 14 }, (_, i) => i - 7);
  return (
    <div className="coin" style={{ width: size, height: size }} aria-hidden="true">
      <div className="coin-spin">
        {layers.map((z) => <span key={z} className="coin-edge" style={{ transform: `translateZ(${z * 0.9}px)` }} />)}
        <div className="coin-face front"><CoinArt /></div>
        <div className="coin-face back"><CoinArt back /></div>
      </div>
    </div>
  );
}

function CoinArt({ back = false }: { back?: boolean }) {
  const ticks = Array.from({ length: 48 }, (_, i) => i * 7.5);
  return (
    <svg viewBox="0 0 120 120" width="100%" height="100%">
      <circle cx="60" cy="60" r="58" fill="var(--coin-face)" />
      <circle cx="60" cy="60" r="52" fill="none" stroke="var(--coin-ink)" strokeWidth="3" />
      <g stroke="var(--coin-ink)" strokeWidth="1.6" strokeLinecap="round">
        {ticks.map((a) => <line key={a} x1="60" y1="12" x2="60" y2={a % 30 === 0 ? 20 : 16} transform={`rotate(${a} 60 60)`} />)}
      </g>
      <circle cx="60" cy="60" r="34" fill="none" stroke="var(--coin-ink)" strokeWidth="2.2" />
      {back
        ? <text x="60" y="66" textAnchor="middle" fontSize="15" fontWeight="800" letterSpacing="2" fill="var(--coin-ink)">NAMYS</text>
        : <path d="M47 76V44h5.4l16.2 21.6V44H74v32h-5.4L52.4 54.4V76z" fill="var(--coin-ink)" />}
    </svg>
  );
}

/** Секция, которая «въезжает» в 3D при прокрутке (IntersectionObserver, один раз). */
export function Reveal({ children, className = '', as: Tag = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'section' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (prefersReducedMotion() || !('IntersectionObserver' in window)) { el.classList.add('in'); return; }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -12% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <Tag ref={ref as any} className={`reveal3d ${className}`}>{children}</Tag>;
}
