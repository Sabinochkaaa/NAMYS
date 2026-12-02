import { useEffect, useRef, useState, type ReactNode } from 'react';
import { preferStatic } from '../lib/motion';
import { useI18n } from '../i18n';

/*
 * Первый экран: 3D-модель Фемиды (рендер из Tripo AI, очищенный от интерфейса), кадры которой
 * управляются прокруткой. Видео не проигрывается само: позиция прокрутки → currentTime.
 * Видео лежит на нашем сервере (без CDN). Reduced motion / экономия трафика / Telegram → статичный кадр.
 */
const PHASES = [0.1, 0.55]; // мрамор → сканирование/голограмма → поворот

export function ThemisScroll({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const track = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [still] = useState(() => preferStatic());
  const [phase, setPhase] = useState(0);
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    // высота шапки: липкий экран встаёт сразу под неё
    const header = document.querySelector<HTMLElement>('.header');
    const setH = () => document.documentElement.style.setProperty('--hh', `${header?.offsetHeight ?? 64}px`);
    setH();
    window.addEventListener('resize', setH);
    return () => window.removeEventListener('resize', setH);
  }, []);

  useEffect(() => {
    if (still) return;
    const v = video.current!;
    const el = track.current!;
    v.src = innerWidth < 700 ? '/media/themis-540.mp4' : '/media/themis-900.mp4';
    v.load();
    // iOS Safari разрешает перемотку только после первого play()
    v.play().then(() => v.pause()).catch(() => {});

    let target = 0, current = 0, raf = 0, lastPhase = -1;
    const read = () => {
      const r = el.getBoundingClientRect();
      const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 64;
      const span = r.height - (innerHeight - hh);
      return Math.min(1, Math.max(0, (hh - r.top) / Math.max(1, span)));
    };
    const tick = () => {
      target = read();
      current += (target - current) * 0.14; // мягкое «догоняние», без рывков колесика
      if (Math.abs(target - current) < 0.0005) current = target;
      const d = v.duration;
      if (d && v.readyState >= 1) {
        const tt = Math.min(d - 0.05, current * d);
        if (Math.abs(v.currentTime - tt) > 1 / 60 && !v.seeking) v.currentTime = tt;
      }
      const p = current < PHASES[0] ? 0 : current < PHASES[1] ? 1 : 2;
      if (p !== lastPhase) { lastPhase = p; setPhase(p); }
      if (bar.current) bar.current.style.transform = `scaleY(${current})`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [still]);

  const caps = t.themis.captions;
  return (
    <section className={`themis${still ? ' still' : ''}`} aria-labelledby="hero-title">
      <div className="themis-track">
        <div className="themis-copy">{children}</div>
        <div className="themis-pin" ref={track}>
        <div className="themis-sticky">
          <figure className="themis-stage" aria-hidden="true">
            {still
              ? <img src="/media/themis-end.webp" alt="" width={900} height={1020} />
              : <video ref={video} muted playsInline preload="auto" poster="/media/themis-poster.webp" disablePictureInPicture />}
            <figcaption className="themis-credit">{t.themis.credit}</figcaption>
          </figure>
          <ol className="themis-steps">
            {caps.map(([h, p], i) => (
              <li key={h} className={still || i === phase ? 'on' : ''}>
                <b>{h}</b><span>{p}</span>
              </li>
            ))}
          </ol>
          {!still && <div className="themis-progress" aria-hidden="true"><i ref={bar} /></div>}
        </div>
        </div>
      </div>
    </section>
  );
}
