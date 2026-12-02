import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { preferStatic } from '../lib/motion';
import { useI18n } from '../i18n';

/*
 * Первый экран: Фемида на весь экран, без рамки. Голограмма из Tripo AI переведена в «гравюру»:
 * светлое в оригинале стало индиго и бирюзой на белом, поэтому фигура стоит прямо на светлом фоне сайта
 * (mix-blend-mode: multiply — белое исчезает, огромный заголовок виден «за» статуей).
 * Видео играет само: вступление один раз, затем бесконечный поворот. Reduced motion / экономия трафика → кадр.
 */
const LOOP_FROM = 10.6333;

export function ThemisHero() {
  const { t } = useI18n();
  const [still] = useState(() => preferStatic());
  const video = useRef<HTMLVideoElement>(null);
  const [intro, setIntro] = useState(true);

  useEffect(() => {
    // первый экран ровно до низа окна: учитываем шапку и тестовую плашку
    const set = () => { const h = document.querySelector('.header'); if (h) document.documentElement.style.setProperty('--hh', `${Math.round(h.getBoundingClientRect().bottom + scrollY)}px`); };
    set(); addEventListener('resize', set);
    return () => removeEventListener('resize', set);
  }, []);

  useEffect(() => {
    if (still) return;
    const v = video.current!;
    v.src = innerWidth < 700 ? '/media/ink-540.mp4' : '/media/ink-900.mp4';
    const loop = () => { v.currentTime = LOOP_FROM; v.play().catch(() => {}); setIntro(false); };
    const onTime = () => { if (v.duration && v.currentTime >= v.duration - 0.08) loop(); };
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('ended', loop);
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) v.play().catch(() => {}); else v.pause(); }, { threshold: 0.1 });
    io.observe(v);
    return () => { io.disconnect(); v.removeEventListener('timeupdate', onTime); v.removeEventListener('ended', loop); };
  }, [still]);

  // глубина: заголовок и статуя смещаются в разные стороны за указателем мыши
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    if (still || e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--px', ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
    e.currentTarget.style.setProperty('--py', ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
  };
  const replay = () => { const v = video.current; if (!v) return; v.currentTime = 0; v.play().catch(() => {}); setIntro(true); };

  return (
    <section className={`stage${still ? ' still' : ''}`} aria-labelledby="hero-title" onPointerMove={onMove}>
      <h1 id="hero-title" className="stage-title">
        <span className="t1">{t.hero.t1}</span>
        <span className="sr-only"> — </span>
        <span className="t2">{t.hero.t2}</span>
      </h1>

      <div className="stage-figure" aria-hidden="true">
        {still
          ? <img src="/media/ink-still.webp" alt="" width={900} height={1020} />
          : <video ref={video} muted playsInline autoPlay preload="auto" poster="/media/ink-poster.webp" disablePictureInPicture />}
        <span className="halo" />
      </div>

      <div className="stage-foot">
        <div className="stage-cta">
          <p>{t.hero.short}</p>
          <div className="ctas">
            <Link to="/report" className="btn primary">{t.hero.cta}</Link>
            <Link to="/status" className="btn secondary">{t.hero.status}</Link>
          </div>
        </div>
        <div className="stage-side">
          {!still && !intro && <button type="button" className="replay" onClick={replay}>{t.themis.replay}</button>}
          <Link to="/about" className="reg">
            <span>{t.themis.registered}</span>
            <b>{t.themis.irn}</b>
          </Link>
        </div>
      </div>
    </section>
  );
}
