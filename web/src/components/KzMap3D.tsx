import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../lib/motion';
import type * as THREE from 'three';

/*
 * Объёмная карта Казахстана: 17 областей и 3 города республиканского значения (границы 2022 года).
 * Высота региона = число обращений. three.js и границы грузятся отдельным файлом,
 * только когда карта появляется на экране.
 *
 * Границы: пакет geokz (A. Rodionov), CC BY 4.0 — https://github.com/arodionoff/geokz
 */

type Feature = { key: string; city: boolean; c: [number, number]; p: number[][][][] };

export interface MapProps {
  /** число обращений по ключу региона; null — скрыто (меньше порога k-анонимности) */
  values: Record<string, number | null>;
  label: (key: string) => string;
  format: (n: number | null) => string;
  /** нет данных — регионы «дышат» волной вместо столбиков */
  idle?: boolean;
  height?: number;
  /** выбранный регион подсвечивается и приподнимается */
  selected?: string | null;
  /** клик по региону (без перетаскивания) */
  onSelect?: (key: string) => void;
  /** палитра: индиго (обращения NAMYS) или бронза (официальная статистика) */
  tone?: 'ink' | 'bronze';
}

function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function KzMap3D({ values, label, format, idle = false, height = 460, selected = null, onSelect, tone = 'ink' }: MapProps) {
  const host = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const valuesRef = useRef({ values, idle, label, format, selected, onSelect });
  valuesRef.current = { values, idle, label, format, selected, onSelect };
  const [state, setState] = useState<'wait' | 'ok' | 'nogl'>('wait');
  const rebuild = useRef<() => void>(() => {});

  useEffect(() => { rebuild.current(); }, [values, idle]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};

    const start = async () => {
      const probe = document.createElement('canvas');
      if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) { setState('nogl'); return; }
      const [T3, { OrbitControls }, data] = await Promise.all([
        import('three'),
        import('three/examples/jsm/controls/OrbitControls.js'),
        import('../assets/kz-regions.json').then((m) => m.default as unknown as Feature[]),
      ]);
      if (disposed) return;
      setState('ok');
      const reduce = prefersReducedMotion();

      const renderer = new T3.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.domElement.setAttribute('aria-hidden', 'true');
      el.prepend(renderer.domElement);

      const scene = new T3.Scene();
      const camera = new T3.PerspectiveCamera(32, 1, 0.1, 200);
      camera.position.set(0, -26, 30);
      camera.up.set(0, 0, 1);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableZoom = false;
      controls.enablePan = false;
      controls.enableDamping = true;
      controls.rotateSpeed = 0.6;
      controls.minPolarAngle = 0.15;
      controls.maxPolarAngle = 1.15;
      controls.target.set(0, 0.2, 1.4);

      scene.add(new T3.HemisphereLight(0xffffff, 0xb9b4d6, 2.1));
      scene.add(new T3.AmbientLight(0xffffff, 0.35));
      const sun = new T3.DirectionalLight(0xffffff, 1.9);
      sun.position.set(-10, -14, 26);
      scene.add(sun);

      const world = new T3.Group();
      scene.add(world);

      const ink = new T3.Color(cssVar('--ink', '#211747'));
      const paper = new T3.Color(cssVar('--card', '#ffffff'));
      const gold = new T3.Color(cssVar('--gold', '#d99a1e'));
      const dark = document.documentElement.getAttribute('data-theme') === 'dark'
        || (!document.documentElement.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches);
      // шкала: светлая бумага → фиолетовый → индиго бренда
      const bronze = tone === 'bronze';
      const low = new T3.Color(bronze ? (dark ? '#3b3226' : '#efe7d6') : dark ? '#3a3566' : '#ebe9f6');
      const mid = new T3.Color(bronze ? (dark ? '#a8822f' : '#c9a24a') : dark ? '#8b7fe0' : '#7a6fd0');
      const high = bronze ? new T3.Color(dark ? '#f3d58f' : '#6b4a12') : dark ? new T3.Color('#f0b94a') : ink;
      const accent = bronze ? new T3.Color(dark ? '#9cc3e8' : '#211747') : gold;
      const scale = (t: number) => (t < 0.5 ? low.clone().lerp(mid, t * 2) : mid.clone().lerp(high, (t - 0.5) * 2));

      type Region = { f: Feature; mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; edge: THREE.LineSegments; target: number; cur: number; delay: number; lift: number };
      const regions: Region[] = [];

      for (const f of data) {
        let geo: THREE.BufferGeometry;
        if (f.city) {
          geo = new T3.CylinderGeometry(0.34, 0.34, 1, 28);
          geo.rotateX(Math.PI / 2);
          geo.translate(f.c[0], f.c[1], 0.5);
        } else {
          const shapes = f.p.map((poly) => {
            const s = new T3.Shape(poly[0].map(([x, y]) => new T3.Vector2(x, y)));
            for (const hole of poly.slice(1)) s.holes.push(new T3.Path(hole.map(([x, y]) => new T3.Vector2(x, y))));
            return s;
          });
          geo = new T3.ExtrudeGeometry(shapes, { depth: 1, bevelEnabled: false });
        }
        const mat = new T3.MeshStandardMaterial({ color: low.clone(), roughness: 0.72, metalness: 0.05 });
        const mesh = new T3.Mesh(geo, mat);
        mesh.userData.key = f.key;
        const edge = new T3.LineSegments(new T3.EdgesGeometry(geo, 30), new T3.LineBasicMaterial({ color: paper, transparent: true, opacity: dark ? 0.35 : 0.9 }));
        mesh.add(edge);
        mesh.scale.z = 0.001;
        world.add(mesh);
        regions.push({ f, mesh, mat, edge, target: 0.3, cur: 0.001, delay: (f.c[0] + 14) * 45, lift: 0 });
      }

      // «сигналы»: расходящиеся кольца над городами республиканского значения
      const rings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; region: Region }[] = [];
      for (const r of regions.filter((x) => x.f.city)) {
        for (let i = 0; i < 2; i++) {
          const mat = new T3.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0, depthWrite: false });
          const ring = new T3.Mesh(new T3.RingGeometry(0.42, 0.52, 48), mat);
          ring.position.set(r.f.c[0], r.f.c[1], 0.05);
          world.add(ring);
          rings.push({ mesh: ring, mat, phase: i * 0.5 + Math.random() * 0.3, region: r });
        }
      }

      // основание — тень страны
      const baseShapes = data.filter((f) => !f.city).flatMap((f) => f.p.map((poly) => new T3.Shape(poly[0].map(([x, y]) => new T3.Vector2(x, y)))));
      const base = new T3.Mesh(new T3.ShapeGeometry(baseShapes), new T3.MeshBasicMaterial({ color: ink, transparent: true, opacity: 0.08 }));
      base.position.set(0.35, -0.45, -0.02);
      world.add(base);

      const applyValues = () => {
        const { values: v, idle: isIdle } = valuesRef.current;
        const nums = Object.values(v).filter((x): x is number => typeof x === 'number');
        const max = Math.max(1, ...nums);
        for (const r of regions) {
          const n = v[r.f.key];
          const t = typeof n === 'number' ? Math.sqrt(n / max) : 0;
          r.target = isIdle ? 0.35 : 0.3 + t * (r.f.city ? 7 : 5);
          r.mat.userData.base = isIdle ? low.clone() : scale(t);
          r.mat.userData.hidden = n === null;
        }
      };
      applyValues();
      rebuild.current = applyValues;

      // наведение
      const ray = new T3.Raycaster();
      const ptr = new T3.Vector2(9, 9);
      let hovered: Region | null = null;
      let interacting = false;
      const onMove = (e: PointerEvent) => {
        const r = renderer.domElement.getBoundingClientRect();
        ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        if (tip.current) { tip.current.style.left = `${e.clientX - r.left}px`; tip.current.style.top = `${e.clientY - r.top}px`; }
      };
      const onLeave = () => { ptr.set(9, 9); };
      let down: { x: number; y: number } | null = null;
      const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
      const onUp = (e: PointerEvent) => {
        if (!down) return;
        const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
        down = null;
        if (moved > 6) return;
        onMove(e);
        ray.setFromCamera(ptr, camera);
        const h = ray.intersectObjects(regions.map((r) => r.mesh), false)[0];
        const key = h ? (h.object.userData.key as string) : null;
        if (key) valuesRef.current.onSelect?.(key);
      };
      renderer.domElement.addEventListener('pointerdown', onDown);
      renderer.domElement.addEventListener('pointerup', onUp);
      renderer.domElement.addEventListener('pointermove', onMove);
      renderer.domElement.addEventListener('pointerleave', onLeave);
      controls.addEventListener('start', () => { interacting = true; });

      const resize = () => {
        const w = el.clientWidth, h = el.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        // отступаем ровно настолько, чтобы страна (~31 ед. в ширину) влезла по горизонтали
        const hf = 2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
        camera.position.setLength(Math.max(30, 17 / Math.tan(hf / 2)));
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      resize();

      let visible = true;
      const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) loop(); });
      io.observe(el);

      const t0 = performance.now();
      let raf = 0;
      const loop = () => {
        cancelAnimationFrame(raf);
        if (!visible || disposed) return;
        const now = performance.now();
        const t = (now - t0) / 1000;
        const { idle: isIdle, selected: sel } = valuesRef.current;

        if (!reduce && !interacting) world.rotation.z = Math.sin(t * 0.18) * 0.09;

        ray.setFromCamera(ptr, camera);
        const hit = ray.intersectObjects(regions.map((r) => r.mesh), false)[0];
        const next = hit ? regions.find((r) => r.mesh === hit.object) ?? null : null;
        if (next !== hovered) {
          hovered = next;
          renderer.domElement.style.cursor = hovered ? 'pointer' : 'grab';
          const { values: v, label: lb, format: fm } = valuesRef.current;
          if (tip.current) {
            tip.current.hidden = !hovered;
            if (hovered) tip.current.innerHTML = `<b>${lb(hovered.f.key)}</b><span>${fm(v[hovered.f.key] ?? null)}</span>`;
          }
        }

        for (const r of regions) {
          const started = reduce || now - t0 > r.delay + 200;
          let goal = started ? r.target : 0.001;
          let wave = 0;
          if (isIdle && !reduce) {
            wave = 0.5 * (1 + Math.sin(t * 1.4 - r.f.c[0] * 0.35 + r.f.c[1] * 0.2));
            goal = 0.25 + 0.55 * wave;
          }
          r.cur += reduce ? goal - r.cur : (goal - r.cur) * 0.08;
          const isSel = sel === r.f.key;
          r.lift += ((isSel ? 0.7 : r === hovered ? 0.35 : 0) - r.lift) * 0.15;
          r.mesh.scale.z = Math.max(0.001, r.cur);
          r.mesh.position.z = r.lift;
          const baseCol = isIdle && !reduce ? low.clone().lerp(mid, wave * 0.75) : (r.mat.userData.base as THREE.Color);
          const dim = sel && !isSel && r !== hovered ? baseCol.clone().lerp(low, 0.55) : baseCol;
          r.mat.color.lerp(isSel || r === hovered ? accent : dim, 0.15);
        }

        if (!reduce) {
          for (const ring of rings) {
            const p = ((t * 0.45 + ring.phase) % 1);
            const k = 1 + p * 3.2;
            ring.mesh.scale.set(k, k, 1);
            ring.mesh.position.z = 0.05;
            ring.mat.opacity = (1 - p) * 0.55;
          }
        }

        controls.update();
        renderer.render(scene, camera);
        raf = requestAnimationFrame(loop);
      };
      loop();

      cleanup = () => {
        cancelAnimationFrame(raf);
        io.disconnect();
        ro.disconnect();
        controls.dispose();
        scene.traverse((o) => {
          const m = o as THREE.Mesh;
          m.geometry?.dispose?.();
          const mat = m.material as THREE.Material | THREE.Material[] | undefined;
          (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose());
        });
        renderer.dispose();
        renderer.domElement.remove();
      };
    };

    // грузим three.js только когда карта близко к экрану
    const lazy = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { lazy.disconnect(); start(); }
    }, { rootMargin: '300px' });
    lazy.observe(el);

    return () => { disposed = true; lazy.disconnect(); cleanup(); };
  }, []);

  return (
    <div className={`kzmap ${state}`} ref={host} style={{ height }}>
      <div className="kzmap-tip" ref={tip} hidden />
      {state === 'nogl' && <p className="kzmap-fallback">3D-карта недоступна в этом браузере. Данные по регионам — в списке ниже.</p>}
    </div>
  );
}
