import { useEffect, useRef, useState } from 'react';
import Matter from 'matter-js';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';

/*
 * «Антистресс»: печать NAMYS из рогатки сносит башню бюрократии.
 * Никаких реальных людей и фотографий — только папки, справки и печати.
 * Физика — matter-js, отрисовка своя (canvas 2D), чтобы держать стиль сайта.
 */

const W = 1000;
const H = 560;
const GROUND = H - 40;
const ANCHOR = { x: 170, y: GROUND - 170 };
const COIN_R = 26;

type Block = Matter.Body & { plugin: { label: string; tone: number; down?: boolean; x0: number; y0: number; w: number; h: number } };
type Particle = { x: number; y: number; vx: number; vy: number; r: number; life: number; rot: number; vr: number; c: string };
type Float = { x: number; y: number; text: string; life: number };

function css(name: string, fb: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
}

export default function Play() {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [shots, setShots] = useState(0);
  const [round, setRound] = useState(1);
  const [cleared, setCleared] = useState(false);
  const api = useRef<{ next: () => void; again: () => void }>({ next: () => {}, again: () => {} });
  const labelsRef = useRef(t.game_labels);
  labelsRef.current = t.game_labels;
  const floatTexts = useRef(t.game_floats);
  floatTexts.current = t.game_floats;

  useEffect(() => {
    const cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    const { Engine, Bodies, Body, Composite, Constraint, Mouse, MouseConstraint, Events, Vector } = Matter;

    const engine = Engine.create({ gravity: { x: 0, y: 1.1 } });
    const world = engine.world;
    let blocks: Block[] = [];
    let coin: Matter.Body;
    let sling: Matter.Constraint;
    let launched = false;
    let firedAt = 0;
    let particles: Particle[] = [];
    let floats: Float[] = [];
    let localScore = 0;
    let shake = 0;

    const colors = {
      ink: css('--ink', '#211747'), paper: css('--card', '#ffffff'), line: css('--line', '#d6d9e2'),
      gold: css('--gold', '#d99a1e'), exit: css('--exit', '#b42318'), safe: css('--safe', '#2d7a57'), bg: css('--paper', '#f4f5f8'),
    };
    const kraft = ['#eadfc4', '#dcd8ee', '#f3e7c9', '#e4e9f2'];

    const ground = Bodies.rectangle(W / 2, GROUND + 30, W * 2, 60, { isStatic: true, friction: 0.9 });
    const wallR = Bodies.rectangle(W + 40, H / 2, 80, H * 2, { isStatic: true });
    Composite.add(world, [ground, wallR]);

    function makeCoin() {
      coin = Bodies.circle(ANCHOR.x, ANCHOR.y, COIN_R, { density: 0.006, restitution: 0.35, friction: 0.4, frictionAir: 0.004 });
      sling = Constraint.create({ pointA: { ...ANCHOR }, bodyB: coin, stiffness: 0.06, damping: 0.01, length: 1 });
      Composite.add(world, [coin, sling]);
      launched = false;
    }

    function buildTower(n: number) {
      blocks.forEach((b) => Composite.remove(world, b));
      blocks = [];
      const labels = labelsRef.current;
      const baseX = 640 + Math.min(n - 1, 3) * 20;
      const levels = Math.min(4 + n, 8);
      let li = 0;
      for (let row = 0; row < levels; row++) {
        const y = GROUND - 26 - row * 52;
        const wide = row % 2 === 1;
        const cols = wide ? 2 : 3;
        for (let c = 0; c < cols; c++) {
          const bw = wide ? 120 : 76;
          const bh = 48;
          const x = baseX + (wide ? (c - 0.5) * 124 : (c - 1) * 82);
          const b = Bodies.rectangle(x, y, bw, bh, { density: 0.0012, friction: 0.6, restitution: 0.05, chamfer: { radius: 4 } }) as Block;
          b.plugin = { label: labels[li++ % (labels.length - 1)], tone: (row + c) % kraft.length, x0: x, y0: y, w: bw, h: bh };
          blocks.push(b);
        }
      }
      // «главная печать» наверху — самая ценная
      const top = Bodies.rectangle(baseX, GROUND - 26 - levels * 52 - 6, 96, 60, { density: 0.0012, friction: 0.6, chamfer: { radius: 6 } }) as Block;
      top.plugin = { label: labels[labels.length - 1], tone: -1, x0: top.position.x, y0: top.position.y, w: 96, h: 60 };
      blocks.push(top);
      Composite.add(world, blocks);
    }

    function burst(x: number, y: number, n: number, c?: string) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = 2 + Math.random() * 6;
        particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 3, r: 4 + Math.random() * 7, life: 1, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: c ?? kraft[(Math.random() * kraft.length) | 0] });
      }
    }

    // мышь/палец
    const mouse = Mouse.create(cv);
    const mc = MouseConstraint.create(engine, { mouse, constraint: { stiffness: 0.05, render: { visible: false } } as any });
    Composite.add(world, mc);
    // matter-js сам учитывает масштаб canvas через CSS; колесо мыши не перехватываем, чтобы страница прокручивалась
    const m = mouse as any;
    for (const ev of ['mousewheel', 'DOMMouseScroll', 'wheel']) cv.removeEventListener(ev, m.mousewheel);
    // таскать можно только печать
    Events.on(mc, 'startdrag', (e: any) => { if (e.body !== coin || launched) (mc as any).body = null; });
    Events.on(mc, 'enddrag', (e: any) => {
      if (e.body === coin && !launched) {
        launched = true;
        firedAt = performance.now();
        setShots((s) => s + 1);
        setTimeout(() => { Composite.remove(world, sling); }, 22);
      }
    });
    // ограничиваем натяжение рогатки
    Events.on(engine, 'beforeUpdate', () => {
      if (!launched && (mc as any).body === coin) {
        const d = Vector.sub(coin.position, ANCHOR);
        const len = Vector.magnitude(d);
        if (len > 150) Body.setPosition(coin, Vector.add(ANCHOR, Vector.mult(d, 150 / len)));
      }
    });

    Events.on(engine, 'collisionStart', (ev) => {
      for (const p of ev.pairs) {
        const other = p.bodyA === coin ? p.bodyB : p.bodyB === coin ? p.bodyA : null;
        if (!other) continue;
        const speed = Vector.magnitude(coin.velocity);
        if (speed > 4 && (other as Block).plugin?.label) {
          burst(p.collision.supports[0]?.x ?? coin.position.x, p.collision.supports[0]?.y ?? coin.position.y, Math.min(24, (speed * 2) | 0));
          shake = Math.min(14, speed * 1.2);
        }
      }
    });

    // подсчёт упавших блоков
    const tickScore = () => {
      for (const b of blocks) {
        if (b.plugin.down) continue;
        const a = ((b.angle % Math.PI) + Math.PI) % Math.PI;
        const tilted = a > 0.6 && a < Math.PI - 0.6;
        const moved = Math.hypot(b.position.x - b.plugin.x0, b.position.y - b.plugin.y0) > 70;
        const off = b.position.x > W + 20 || b.position.y > H + 40;
        if (tilted || moved || off) {
          b.plugin.down = true;
          const pts = b.plugin.tone === -1 ? 500 : 100;
          localScore += pts;
          setScore(localScore);
          const fl = floatTexts.current;
          floats.push({ x: b.position.x, y: b.position.y - 30, text: `+${pts} ${fl[(Math.random() * fl.length) | 0]}`, life: 1 });
          burst(b.position.x, b.position.y, 10);
        }
      }
      if (blocks.length && blocks.every((b) => b.plugin.down)) setCleared(true);
    };

    function reset(next = false) {
      if (coin) Composite.remove(world, coin);
      Composite.remove(world, sling);
      particles = [];
      floats = [];
      setCleared(false);
      setRound((r) => {
        const n = next ? r + 1 : r;
        buildTower(n);
        return n;
      });
      makeCoin();
    }
    api.current.next = () => reset(true);
    api.current.again = () => { localScore = 0; setScore(0); setShots(0); reset(false); };

    buildTower(1);
    makeCoin();

    // рисование
    function roundRect(w: number, h: number, r: number) {
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, r);
    }
    function drawCoin(x: number, y: number, a: number) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.fillStyle = '#f6efe0';
      ctx.strokeStyle = colors.ink;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, COIN_R, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 24; i++) {
        ctx.rotate(Math.PI / 12);
        ctx.beginPath(); ctx.moveTo(0, -COIN_R + 4); ctx.lineTo(0, -COIN_R + (i % 3 === 0 ? 9 : 7)); ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(0, 0, COIN_R * 0.62, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = colors.ink;
      ctx.font = `800 ${COIN_R * 0.8}px 'Golos Text', sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('N', 0, 1);
      ctx.restore();
    }

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(32, now - last);
      last = now;
      Engine.update(engine, dt);
      tickScore();
      // новая печать, когда прошлая улетела или остановилась
      if (launched && (now - firedAt > 5000 || coin.position.x > W + 60 || coin.position.y > H + 60 || (now - firedAt > 1500 && coin.speed < 0.15))) {
        Composite.remove(world, coin);
        makeCoin();
      }

      ctx.save();
      ctx.clearRect(0, 0, W, H);
      if (shake > 0.2) { ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake); shake *= 0.86; }

      // фон: лист в клетку
      ctx.fillStyle = colors.bg; ctx.fillRect(-20, -20, W + 40, H + 40);
      ctx.strokeStyle = colors.line; ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
      for (let x = 0; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 0; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      ctx.globalAlpha = 1;

      // пол — стол
      ctx.fillStyle = colors.ink; ctx.fillRect(0, GROUND, W, 6);
      ctx.globalAlpha = 0.07; ctx.fillRect(0, GROUND + 6, W, H); ctx.globalAlpha = 1;

      // рогатка
      ctx.strokeStyle = colors.ink; ctx.lineWidth = 10; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(ANCHOR.x, GROUND); ctx.lineTo(ANCHOR.x, ANCHOR.y + 40); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ANCHOR.x, ANCHOR.y + 40); ctx.lineTo(ANCHOR.x - 22, ANCHOR.y - 6); ctx.moveTo(ANCHOR.x, ANCHOR.y + 40); ctx.lineTo(ANCHOR.x + 22, ANCHOR.y - 6); ctx.stroke();
      if (!launched) {
        ctx.strokeStyle = colors.gold; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(ANCHOR.x - 22, ANCHOR.y - 6); ctx.lineTo(coin.position.x, coin.position.y); ctx.lineTo(ANCHOR.x + 22, ANCHOR.y - 6); ctx.stroke();
        // пунктир траектории при натяжении
        const d = Vector.sub(ANCHOR, coin.position);
        if (Vector.magnitude(d) > 20) {
          let px = coin.position.x, py = coin.position.y;
          let vx = d.x * 0.34, vy = d.y * 0.34;
          ctx.fillStyle = colors.ink; ctx.globalAlpha = 0.35;
          for (let i = 0; i < 16; i++) {
            px += vx * 1.6; py += vy * 1.6; vy += 1.1 * 1.6 * 0.9;
            ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill();
          }
          ctx.globalAlpha = 1;
        }
      }

      // блоки-папки
      for (const b of blocks) {
        const bw = b.plugin.w;
        const bh = b.plugin.h;
        ctx.save();
        ctx.translate(b.position.x, b.position.y);
        ctx.rotate(b.angle);
        const isTop = b.plugin.tone === -1;
        ctx.fillStyle = isTop ? colors.exit : kraft[b.plugin.tone];
        ctx.strokeStyle = colors.ink; ctx.lineWidth = 2;
        roundRect(bw, bh, 5); ctx.fill(); ctx.stroke();
        // корешок папки
        ctx.fillStyle = isTop ? 'rgba(255,255,255,.2)' : 'rgba(33,23,71,.08)';
        ctx.fillRect(-bw / 2 + 3, -bh / 2 + 3, 8, bh - 6);
        ctx.fillStyle = isTop ? '#fff' : colors.ink;
        ctx.font = `700 ${bw > 100 ? 14 : 12}px 'Golos Text', sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(b.plugin.label, 4, 1, bw - 18);
        ctx.restore();
      }

      drawCoin(coin.position.x, coin.position.y, coin.angle);

      // бумажки
      particles = particles.filter((p) => p.life > 0);
      for (const p of particles) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.25; p.vx *= 0.99; p.rot += p.vr; p.life -= 0.012;
        ctx.save(); ctx.globalAlpha = Math.max(0, p.life); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.c; ctx.strokeStyle = colors.ink; ctx.lineWidth = 1;
        ctx.fillRect(-p.r, -p.r * 0.7, p.r * 2, p.r * 1.4); ctx.strokeRect(-p.r, -p.r * 0.7, p.r * 2, p.r * 1.4);
        ctx.restore();
      }
      // всплывающие очки
      floats = floats.filter((f) => f.life > 0);
      for (const f of floats) {
        f.y -= 0.8; f.life -= 0.012;
        ctx.globalAlpha = Math.max(0, f.life);
        ctx.fillStyle = colors.safe; ctx.font = `800 20px 'Golos Text', sans-serif`; ctx.textAlign = 'center';
        ctx.fillText(f.text, f.x, f.y);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      Mouse.clearSourceEvents?.(mouse);
      Engine.clear(engine);
      Composite.clear(world, false);
    };
  }, []);

  return (
    <div className="wrap play">
      <div className="play-head">
        <div>
          <h1>{t.game_title}</h1>
          <p className="muted">{t.game_text}</p>
        </div>
        <dl className="play-score" aria-live="polite">
          <div><dt>{t.game_score}</dt><dd>{score}</dd></div>
          <div><dt>{t.game_shots}</dt><dd>{shots}</dd></div>
          <div><dt>{t.game_round}</dt><dd>{round}</dd></div>
        </dl>
      </div>
      <div className="play-stage">
        <canvas ref={canvas} width={W} height={H} aria-label={t.game_aria} role="img" />
        {cleared && (
          <div className="play-win">
            <p className="play-win-title">{t.game_win}</p>
            <button className="btn" onClick={() => api.current.next()}>{t.game_next}</button>
          </div>
        )}
      </div>
      <div className="play-foot">
        <button className="btn ghost small" onClick={() => api.current.again()}>{t.game_new}</button>
        <p className="small muted">{t.game_note} <Link to="/report">{t.game_cta}</Link></p>
      </div>
    </div>
  );
}
