import { useEffect, useRef, useState } from 'react';
import type * as THREE from 'three';
import { preferStatic, prefersReducedMotion } from '../lib/motion';

/*
 * Авторская 3D-композиция главной (ТЗ v2.0, п. 11.4): сложенная архитектурная лента образует открытый проём,
 * сквозь который проходит бирюзовая дорожка — метафора доверительного защищённого канала.
 * three.js грузится отдельным чанком после первой отрисовки и не влияет на LCP.
 * Телефон, WebView, экономия трафика, reduced motion, отсутствие или сбой WebGL → статичная иллюстрация.
 */
const STATIC_SRC = '/media/ribbon.png';

type V3 = [number, number, number];
// осевая линия ленты и направление её ширины в каждой вершине; повтор вершины с другой шириной — сгиб
const PATH: { p: V3; w: V3 }[] = [
  { p: [-3.4, 0, -0.5], w: [0, 0, 1] },
  { p: [-1.05, 0, -0.5], w: [0, 0, 1] },
  { p: [-1.05, 2.55, -0.5], w: [0, 0, 1] },
  { p: [1.15, 2.55, -0.5], w: [0, 0, 1] },
  { p: [1.15, 0.95, -0.5], w: [0, 0, 1] },
  { p: [1.15, 0.95, -0.5], w: [0.71, 0, 0.71] },
  { p: [1.9, 0.0, 0.6], w: [0.71, 0, 0.71] },
  { p: [1.9, 0.0, 0.6], w: [1, 0, 0] },
  { p: [1.9, 0.0, 2.6], w: [1, 0, 0] },
];
const WIDTH = 1.15;

export function Ribbon3D() {
  const host = useRef<HTMLDivElement>(null);
  const [gl, setGl] = useState<'off' | 'loading' | 'on'>(() => (preferStatic() ? 'off' : 'loading'));

  useEffect(() => {
    if (gl === 'off') return;
    const el = host.current!;
    let disposed = false;
    let cleanup = () => {};

    const start = async () => {
      const probe = document.createElement('canvas');
      if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) { setGl('off'); return; }
      let T3: typeof import('three');
      try { T3 = await import('three'); } catch { setGl('off'); return; }
      if (disposed) return;
      const reduce = prefersReducedMotion();

      let renderer: THREE.WebGLRenderer;
      try { renderer = new T3.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }); } catch { setGl('off'); return; }
      renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia('(pointer: coarse)').matches ? 1.5 : 2));
      renderer.domElement.setAttribute('aria-hidden', 'true');
      renderer.domElement.addEventListener('webglcontextlost', () => setGl('off'));
      el.appendChild(renderer.domElement);

      const scene = new T3.Scene();
      const camera = new T3.PerspectiveCamera(30, 1, 0.1, 100);
      camera.position.set(5.2, 3.6, 8.4);
      const target = new T3.Vector3(0, 1.05, 0.2);
      camera.lookAt(target);

      scene.add(new T3.HemisphereLight(0xfffdf6, 0xd9d4c4, 1.6));
      const key = new T3.DirectionalLight(0xffffff, 2.2);
      key.position.set(-4, 7, 6);
      scene.add(key);
      const rim = new T3.DirectionalLight(0x9fe3df, 0.8);
      rim.position.set(5, 2, -6);
      scene.add(rim);

      const world = new T3.Group();
      scene.add(world);

      // --- лента: одна геометрия, две стороны разного цвета (индиго снаружи, бирюза внутри) ---
      const lengths = PATH.slice(1).map((v, i) => Math.hypot(v.p[0] - PATH[i].p[0], v.p[1] - PATH[i].p[1], v.p[2] - PATH[i].p[2]));
      const total = lengths.reduce((a, b) => a + b, 0);
      const geo = new T3.BufferGeometry();
      const maxVerts = PATH.length * 2;
      const pos = new Float32Array(maxVerts * 3);
      geo.setAttribute('position', new T3.BufferAttribute(pos, 3));
      const idx: number[] = [];
      for (let i = 0; i < PATH.length - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      geo.setIndex(idx);

      const build = (progress: number) => {
        let left = progress * total;
        let n = 0;
        const put = (p: V3, w: V3) => {
          pos.set([p[0] - w[0] * WIDTH / 2, p[1] - w[1] * WIDTH / 2, p[2] - w[2] * WIDTH / 2], n * 6);
          pos.set([p[0] + w[0] * WIDTH / 2, p[1] + w[1] * WIDTH / 2, p[2] + w[2] * WIDTH / 2], n * 6 + 3);
          n++;
        };
        put(PATH[0].p, PATH[0].w);
        for (let i = 1; i < PATH.length; i++) {
          const seg = lengths[i - 1];
          if (seg === 0) { put(PATH[i].p, PATH[i].w); continue; }
          if (left <= 0) break;
          const k = Math.min(1, left / seg);
          const a = PATH[i - 1].p, b = PATH[i].p;
          put([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k], PATH[i].w);
          left -= seg;
        }
        geo.setDrawRange(0, Math.max(0, (n - 1) * 6));
        geo.attributes.position.needsUpdate = true;
        geo.computeVertexNormals();
      };

      const outer = new T3.MeshStandardMaterial({ color: 0x241a52, roughness: 0.55, metalness: 0.05, side: T3.FrontSide, flatShading: true });
      const inner = new T3.MeshStandardMaterial({ color: 0x168b87, roughness: 0.5, metalness: 0.05, side: T3.BackSide, flatShading: true });
      world.add(new T3.Mesh(geo, outer), new T3.Mesh(geo, inner));

      // --- дорожка сквозь проём ---
      const lane = new T3.Mesh(
        new T3.PlaneGeometry(0.42, 7.2),
        new T3.MeshBasicMaterial({ color: 0x168b87, transparent: true, opacity: 0.85 }),
      );
      lane.rotation.x = -Math.PI / 2;
      lane.position.set(0.05, 0.004, -0.2);
      lane.scale.y = 0.001;
      world.add(lane);

      // --- мягкая тень ---
      const sh = document.createElement('canvas');
      sh.width = sh.height = 128;
      const g = sh.getContext('2d')!;
      const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
      grad.addColorStop(0, 'rgba(33,23,71,0.16)');
      grad.addColorStop(0.7, 'rgba(33,23,71,0.05)');
      grad.addColorStop(1, 'rgba(33,23,71,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      const shadow = new T3.Mesh(new T3.PlaneGeometry(8, 5.2), new T3.MeshBasicMaterial({ map: new T3.CanvasTexture(sh), transparent: true, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(-0.2, -0.01, 0.4);
      world.add(shadow);

      const resize = () => {
        const w = el.clientWidth, h = el.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      resize();

      // мягкая реакция на указатель (параллакс), без резких импульсов
      let tx = 0, ty = 0, cx = 0, cy = 0;
      const onMove = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
        ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      };
      if (!reduce) window.addEventListener('pointermove', onMove, { passive: true });
      // ленту можно повернуть пальцем или мышью; вертикальная прокрутка страницы не блокируется
      let yaw = 0, dragX: number | null = null;
      const cv = renderer.domElement;
      cv.style.touchAction = 'pan-y';
      cv.style.cursor = 'grab';
      const down = (e: PointerEvent) => { dragX = e.clientX; cv.style.cursor = 'grabbing'; };
      const drag = (e: PointerEvent) => { if (dragX === null) return; yaw += (e.clientX - dragX) * 0.008; dragX = e.clientX; if (reduce) renderer.render(scene, camera); world.rotation.y = yaw; };
      const up = () => { dragX = null; cv.style.cursor = 'grab'; };
      cv.addEventListener('pointerdown', down);
      window.addEventListener('pointermove', drag, { passive: true });
      window.addEventListener('pointerup', up);

      let visible = true;
      const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); } });
      io.observe(el);

      const t0 = performance.now();
      let raf = 0;
      const ease = (x: number) => 1 - Math.pow(1 - x, 3);
      const loop = (now: number) => {
        if (!visible || disposed) return;
        const t = (now - t0) / 1000;
        const p = reduce ? 1 : ease(Math.min(1, t / 2.2));
        build(p);
        lane.scale.y = reduce ? 1 : ease(Math.min(1, Math.max(0, (t - 1.4) / 1.4))) + 0.001;
        if (!reduce) {
          cx += (tx - cx) * 0.04;
          cy += (ty - cy) * 0.04;
          // полный цикл покачивания ~10 с
          world.rotation.y = yaw + Math.sin((t * Math.PI * 2) / 10) * 0.12 + cx * 0.08;
          world.rotation.x = cy * 0.03;
          world.position.y = Math.sin((t * Math.PI * 2) / 10) * 0.04;
        }
        renderer.render(scene, camera);
        if (!reduce || p < 1) raf = requestAnimationFrame(loop);
      };
      build(reduce ? 1 : 0);
      setGl('on');
      raf = requestAnimationFrame(loop);

      cleanup = () => {
        cancelAnimationFrame(raf);
        io.disconnect();
        ro.disconnect();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointermove', drag);
        window.removeEventListener('pointerup', up);
        geo.dispose(); outer.dispose(); inner.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    };

    // 3D стартует после первой отрисовки страницы, чтобы не задерживать текст и кнопки
    const id = window.setTimeout(() => { start().catch(() => setGl('off')); }, 250);
    return () => { disposed = true; clearTimeout(id); cleanup(); };
  }, [gl === 'off']); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`ribbon ribbon-${gl}`} ref={host} aria-hidden="true">
      <img className="ribbon-static" src={STATIC_SRC} alt="" width={1200} height={960} decoding="async" />
    </div>
  );
}
