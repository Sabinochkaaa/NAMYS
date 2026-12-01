import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { prefersReducedMotion } from '../lib/motion';
import { useConfig } from '../config';
import { TREND } from '../data/kzOfficial';

/*
 * Кинематографичный первый экран: кадр с Фемидой (или видео, если оно есть)
 * + медленный наезд камеры, параллакс за курсором, золотая пыль в лучах света, плёночное зерно.
 * Всё медиа — со своего сервера: никаких сторонних CDN, IP посетителя никуда не уходит.
 */
const VIDEO = '/media/hero.mp4';
const POSTER = '/media/hero.jpg';

function Dust() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    if (prefersReducedMotion()) return;
    let w = 0, h = 0, raf = 0, visible = true;
    const dpr = Math.min(devicePixelRatio, 2);
    const resize = () => {
      w = cv.clientWidth; h = cv.clientHeight;
      cv.width = w * dpr; cv.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const N = Math.round(Math.min(110, (w * h) / 14000));
    const ps = Array.from({ length: N }, () => ({
      x: Math.random(), y: Math.random(), z: 0.3 + Math.random() * 0.7,
      vx: (Math.random() - 0.5) * 0.00012, vy: -0.00004 - Math.random() * 0.00012, ph: Math.random() * Math.PI * 2,
    }));
    let mx = 0.7, my = 0.4;
    const onMove = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); mx = (e.clientX - r.left) / r.width; my = (e.clientY - r.top) / r.height; };
    window.addEventListener('pointermove', onMove);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) loop(0); });
    io.observe(cv);
    const ro = new ResizeObserver(resize);
    ro.observe(cv);
    const loop = (t: number) => {
      cancelAnimationFrame(raf);
      if (!visible) return;
      ctx.clearRect(0, 0, w, h);
      for (const p of ps) {
        p.x += p.vx * 16 + Math.sin(t / 2400 + p.ph) * 0.00006;
        p.y += p.vy * 16;
        // частицы мягко отталкиваются от курсора
        const dx = p.x - mx, dy = p.y - my, d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { p.x += dx * 0.02; p.y += dy * 0.02; }
        if (p.y < -0.02) { p.y = 1.02; p.x = Math.random(); }
        if (p.x < -0.02) p.x = 1.02; if (p.x > 1.02) p.x = -0.02;
        // ярче в полосе света из окна справа
        const beam = Math.max(0, 1 - Math.abs((p.x - 0.82) + (p.y - 0.2) * 0.55) * 3.2);
        const a = (0.12 + beam * 0.75) * (0.55 + 0.45 * Math.sin(t / 900 + p.ph)) * p.z;
        const r = 0.6 + p.z * 1.6;
        ctx.beginPath();
        ctx.fillStyle = `rgba(255, 214, 150, ${a.toFixed(3)})`;
        ctx.arc(p.x * w, p.y * h, r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); window.removeEventListener('pointermove', onMove); };
  }, []);
  return <canvas ref={ref} className="cine-dust" aria-hidden="true" />;
}

export function CinemaHero() {
  const { t } = useI18n();
  const root = useRef<HTMLElement>(null);
  const cfg = useConfig();
  const [videoFailed, setVideoFailed] = useState(false);
  // видео и кадр подключаются, только если файлы реально лежат на сервере
  const wantVideo = Boolean(cfg?.hero?.video) && !videoFailed && !prefersReducedMotion() && !(navigator as any).connection?.saveData;
  const hasImage = Boolean(cfg?.hero?.image);

  // параллакс: кадр чуть смещается за курсором и при прокрутке
  useEffect(() => {
    const el = root.current;
    if (!el || prefersReducedMotion()) return;
    let raf = 0, tx = 0, ty = 0, cx = 0, cy = 0, sc = 0;
    const loop = () => {
      cx += (tx - cx) * 0.06; cy += (ty - cy) * 0.06;
      el.style.setProperty('--px', `${(cx * -14).toFixed(2)}px`);
      el.style.setProperty('--py', `${(cy * -10 + sc * 0.25).toFixed(2)}px`);
      el.style.setProperty('--fade', `${Math.min(1, sc / 600).toFixed(3)}`);
      raf = requestAnimationFrame(loop);
    };
    const move = (e: PointerEvent) => { tx = e.clientX / innerWidth - 0.5; ty = e.clientY / innerHeight - 0.5; };
    const scroll = () => { sc = scrollY; };
    addEventListener('pointermove', move);
    addEventListener('scroll', scroll, { passive: true });
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); removeEventListener('pointermove', move); removeEventListener('scroll', scroll); };
  }, []);

  const words = t.hero_title.split(' ');
  return (
    <section className="cine" ref={root} aria-labelledby="cine-title">
      <div className="cine-media" aria-hidden="true">
        {wantVideo
          ? <video className="cine-frame" src={VIDEO} poster={hasImage ? POSTER : undefined} autoPlay muted loop playsInline preload="auto" onError={() => setVideoFailed(true)} />
          : hasImage
            ? <img className="cine-frame kb" src={POSTER} alt="" decoding="async" fetchPriority="high" />
            : <div className="cine-frame cine-fallback" />}
      </div>
      <div className="cine-rays" aria-hidden="true"><span /><span /><span /></div>
      <Dust />
      <div className="cine-shade" aria-hidden="true" />
      <div className="cine-grain" aria-hidden="true" />

      <div className="wrap cine-content">
        <p className="cine-kicker"><span className="cine-rule" aria-hidden="true" />{t.cine_kicker}</p>
        <h1 id="cine-title" className="cine-title" aria-label={t.hero_title}>
          {words.map((w, i) => (
            <Fragment key={`${w}${i}`}><span className="w" aria-hidden="true"><span style={{ animationDelay: `${300 + i * 70}ms` }}>{w}</span></span>{' '}</Fragment>
          ))}
        </h1>
        <p className="cine-lead">{t.hero_text}</p>
        <div className="cine-ctas">
          <Link to="/report" className="btn gold">{t.hero_cta}</Link>
          <Link to="/status" className="btn glass">{t.hero_status}</Link>
        </div>
      </div>

      <a href="#of-title" className="hs-card" aria-label={`${t.hs_title}: ${TREND.map((x) => `${x.year} — ${x.n}`).join(', ')}`}>
        <span className="hs-t">{t.hs_title}</span>
        <span className="hs-bars" aria-hidden="true">
          {TREND.map((x, i) => (
            <span key={x.year} className="hs-col">
              <b>{x.n}</b>
              <i style={{ height: `${(x.n / 1200) * 100}%`, animationDelay: `${1200 + i * 140}ms` }} />
              <em>{x.year}</em>
            </span>
          ))}
        </span>
        <span className="hs-note">{t.hs_note}</span>
      </a>

      <div className="wrap cine-facts">
        {t.cine_facts.map(([big, small]) => (
          <div key={big}><b>{big}</b><span>{small}</span></div>
        ))}
        <a href="#how" className="cine-scroll" aria-label={t.cine_scroll}><span /></a>
      </div>
    </section>
  );
}
