import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { preferStatic } from '../lib/motion';
import { useI18n } from '../i18n';
import { useA11y } from '../lib/a11y';

/*
 * Первый экран: мраморная Фемида на весь экран.
 * «Вау»-момент — собственный WebGL-шейдер (без библиотек и CDN): статуя проявляется из шума снизу вверх
 * с бирюзовой кромкой, по мрамору раз в несколько секунд проходит световой блик, а курсор оставляет
 * на камне «жидкую» волну. Reduced motion / экономия трафика / нет WebGL → та же картинка без эффектов.
 */
const ASPECT = 1430 / 2488;

const VERT = `attribute vec2 p; varying vec2 v; void main(){ v = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
const FRAG = `
precision highp float;
varying vec2 v;
uniform sampler2D tex;
uniform float t, rev, hov;
uniform vec2 m;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * n(p); p *= 2.03; a *= .5; } return s; }
void main(){
  vec2 uv = vec2(v.x, 1. - v.y);
  vec2 d = uv - m; d.x *= ${ASPECT.toFixed(4)};
  float r = length(d);
  uv += normalize(d + 1e-5) * sin(r * 70. - t * 5.) * .0045 * exp(-r * 9.) * hov;
  vec4 c = texture2D(tex, uv);
  float k = fbm(uv * vec2(4., 7.) + t * .05);
  float front = rev * 1.45 - .2;
  float edge = (1. - uv.y) * .85 + k * .55;
  float a = smoothstep(edge - .015, edge + .015, front);
  float rim = smoothstep(.07, 0., abs(front - edge)) * (1. - smoothstep(.98, 1., rev));
  float sweep = smoothstep(.09, 0., abs(uv.x + uv.y * .35 - mod(t * .18, 2.6) + .5)) * .22;
  vec3 col = c.rgb + sweep * c.a;
  vec3 teal = vec3(.21, .70, .68);
  col = mix(col, teal * c.a, rim);
  float alpha = max(c.a * a, rim * c.a * .9);
  gl_FragColor = vec4(col * (alpha / max(c.a, 1e-4)), alpha);
}`;

export function ThemisHero() {
  const { t } = useI18n();
  const { prefs } = useA11y();
  const [fxOk, setFx] = useState(() => !preferStatic());
  const fx = fxOk && !prefs.calm;
  const canvas = useRef<HTMLCanvasElement>(null);
  const hero = useRef<HTMLElement>(null);

  useEffect(() => {
    const set = () => { const h = document.querySelector('.header'); if (h) document.documentElement.style.setProperty('--hh', `${Math.round(h.getBoundingClientRect().bottom + scrollY)}px`); };
    set(); addEventListener('resize', set);
    return () => removeEventListener('resize', set);
  }, []);

  useEffect(() => {
    if (!fx) return;
    const cv = canvas.current!;
    const gl = cv.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) { setFx(false); return; }
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { setFx(false); return; }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = (n: string) => gl.getUniformLocation(prog, n);
    const uT = U('t'), uRev = U('rev'), uHov = U('hov'), uM = U('m');

    let raf = 0, start = 0, ready = false, visible = true;
    const mouse = { x: .5, y: .5, tx: .5, ty: .5, hov: 0, thov: 0 };
    const img = new Image();
    img.src = innerWidth < 800 ? '/media/themis-1100.webp' : '/media/themis-1800.webp';
    img.decode().then(() => {
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      ready = true; start = performance.now();
      cv.classList.add('on');
    }).catch(() => setFx(false));

    const resize = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      cv.width = Math.max(1, Math.round(cv.clientWidth * dpr)); cv.height = Math.max(1, Math.round(cv.clientHeight * dpr));
      gl.viewport(0, 0, cv.width, cv.height);
    };
    const ro = new ResizeObserver(resize); ro.observe(cv); resize();
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }, { threshold: 0 });
    io.observe(cv);

    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      mouse.tx = (e.clientX - r.left) / r.width; mouse.ty = (e.clientY - r.top) / r.height;
      mouse.thov = e.pointerType === 'mouse' && mouse.tx > -.1 && mouse.tx < 1.1 && mouse.ty > -.1 && mouse.ty < 1.1 ? 1 : 0;
      hero.current?.style.setProperty('--px', (e.clientX / innerWidth - .5).toFixed(3));
      hero.current?.style.setProperty('--py', (e.clientY / innerHeight - .5).toFixed(3));
    };
    addEventListener('pointermove', onMove, { passive: true });

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!ready || !visible || document.hidden) return;
      mouse.x += (mouse.tx - mouse.x) * .08; mouse.y += (mouse.ty - mouse.y) * .08; mouse.hov += (mouse.thov - mouse.hov) * .05;
      const el = (now - start) / 1000;
      const rev = Math.min(1, el / 2.6);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uT, el); gl.uniform1f(uRev, 1 - Math.pow(1 - rev, 3)); gl.uniform1f(uHov, mouse.hov); gl.uniform2f(uM, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); removeEventListener('pointermove', onMove); gl.getExtension('WEBGL_lose_context')?.loseContext(); };
  }, [fx]);

  return (
    <section className={`stage${fx ? '' : ' still'}`} aria-labelledby="hero-title" ref={hero}>
      <div className="stage-copy">
        <h1 id="hero-title" className="stage-title">
          <span>{t.hero.big1}</span> <span>{t.hero.big2}</span>
        </h1>
        <p className="stage-sub">{t.hero.short}</p>
        <div className="ctas">
          <Link to="/report" className="btn primary">{t.hero.cta}</Link>
          <Link to="/status" className="btn secondary">{t.hero.status}</Link>
        </div>
      </div>

      <div className="stage-figure" aria-hidden="true">
        <span className="floor" />
        {fx
          ? <canvas ref={canvas} />
          : <img src="/media/themis-1100.webp" alt="" width={632} height={1100} />}
      </div>

      <Link to="/about" className="stage-reg">
        <span>{t.themis.registered}</span>
        <b>{t.themis.irn}</b>
      </Link>
    </section>
  );
}
