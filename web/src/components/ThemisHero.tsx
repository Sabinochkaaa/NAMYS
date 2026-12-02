import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { preferStatic } from '../lib/motion';
import { useI18n } from '../i18n';

/*
 * Первый экран в духе музейной экспозиции: витрина с 3D-голограммой Фемиды (рендер Tripo AI,
 * очищенный от интерфейса). Видео играет само: мрамор → сканирование → голограмма, затем бесконечно
 * повторяется только поворот (точка петли — ключевой кадр, конец ролика плавно перетекает в неё).
 * Заголовок «заходит» в витрину: часть букв над тёмным стеклом становится светлой.
 * Видео — с нашего сервера, без CDN. Reduced motion / экономия трафика / Telegram → неподвижный кадр.
 */
const LOOP_FROM = 10.6333;

export function ThemisHero() {
  const { t } = useI18n();
  const [still] = useState(() => preferStatic());
  const title = useRef<HTMLHeadingElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [intro, setIntro] = useState(true);

  // Совмещаем светлую копию заголовка внутри витрины с настоящим заголовком и вырезаем у настоящего
  // ту часть, что лежит над витриной (clip-path evenodd). Без пересечения — ничего не делаем.
  const align = useCallback(() => {
    const h = title.current, g = ghost.current, b = box.current;
    if (!h || !g || !b) return;
    const hr = h.getBoundingClientRect(), br = b.getBoundingClientRect();
    const overlaps = hr.right > br.left + 1 && hr.bottom > br.top && hr.top < br.bottom;
    g.style.display = overlaps ? 'block' : 'none';
    if (!overlaps) { h.style.clipPath = ''; return; }
    g.style.width = `${hr.width}px`;
    g.style.transform = `translate(${hr.left - br.left}px, ${hr.top - br.top}px)`;
    const x0 = br.left - hr.left, y0 = br.top - hr.top, x1 = br.right - hr.left, y1 = br.bottom - hr.top;
    h.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x0}px ${y0}px, ${x1}px ${y0}px, ${x1}px ${y1}px, ${x0}px ${y1}px, ${x0}px ${y0}px)`;
  }, []);

  useLayoutEffect(() => {
    align();
    const ro = new ResizeObserver(align);
    if (title.current) ro.observe(title.current);
    if (box.current) ro.observe(box.current);
    document.fonts?.ready.then(align);
    return () => ro.disconnect();
  }, [align, t]);

  useEffect(() => {
    if (still) return;
    const v = video.current!;
    v.src = innerWidth < 700 ? '/media/themis-540.mp4' : '/media/themis-900.mp4';
    const loop = () => { v.currentTime = LOOP_FROM; v.play().catch(() => {}); setIntro(false); };
    const onTime = () => { if (v.duration && v.currentTime >= v.duration - 0.08) loop(); };
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('ended', loop);
    // вне экрана видео стоит на паузе — бережём батарею
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) v.play().catch(() => {}); else v.pause(); }, { threshold: 0.15 });
    io.observe(v);
    return () => { io.disconnect(); v.removeEventListener('timeupdate', onTime); v.removeEventListener('ended', loop); };
  }, [still]);

  // мягкий параллакс: кольцо и голограмма слегка следуют за указателем (только мышь)
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    if (still || e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--px', ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
    e.currentTarget.style.setProperty('--py', ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
  };
  const replay = () => { const v = video.current; if (!v) return; v.currentTime = 0; v.play().catch(() => {}); setIntro(true); };

  return (
    <section className={`hero${still ? ' still' : ''}`} aria-labelledby="hero-title" onPointerMove={onMove}>
      <div className="wrap hero-grid">
        <div className="hero-copy">
          <h1 id="hero-title" ref={title}>{t.hero.title}</h1>
          <p className="lead">{t.hero.lead}</p>
          <div className="ctas">
            <Link to="/report" className="btn primary">{t.hero.cta}</Link>
            <Link to="/status" className="btn secondary">{t.hero.status}</Link>
          </div>
        </div>

        <figure className="vitrine">
          <div className="vitrine-glass" ref={box}>
            <span className="ring" aria-hidden="true" />
            {still
              ? <img src="/media/themis-poster.webp" alt="" width={900} height={1020} />
              : <video ref={video} muted playsInline autoPlay preload="auto" poster="/media/themis-poster.webp" disablePictureInPicture aria-hidden="true" />}
            <span className="glow" aria-hidden="true" />
            <div className="vitrine-ghost" ref={ghost} aria-hidden="true">{t.hero.title}</div>
            {!still && !intro && <button type="button" className="vitrine-replay" onClick={replay}>{t.themis.replay}</button>}
          </div>
          <figcaption className="plaque">
            <b>{t.themis.plaqueTitle}</b>
            <span>{t.themis.plaque}</span>
            <span className="credit">{t.themis.credit}</span>
          </figcaption>
        </figure>

        <div className="hero-aside">
          <p className="note">{t.hero.note}</p>
          <Link to="/about" className="reg">
            <span>{t.themis.registered}</span>
            <b>{t.themis.irn}</b>
          </Link>
        </div>
      </div>
    </section>
  );
}
