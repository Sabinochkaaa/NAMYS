import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { prefersReducedMotion } from '../lib/motion';
import { ReliefEngine, type EngineStats, type EnvId, type Mode, type ToolId } from './engine';
import { DEFAULT_CHARACTER, type CharacterParams } from './character';
import { ROLES, TEMPLATES, TOOLS, paramsFromText } from './presets';
import { ToolIcon } from './icons';
import './relief.css';

/*
 * NAMYS RELIEF — изолированный игровой модуль (отдельный чанк, свой обработчик ошибок).
 * Не импортирует ничего из модулей обращений и не вызывает их API. Состояние — только в памяти вкладки.
 */
type Tab = 'free' | 'creator' | 'lab' | 'relax' | 'scene' | 'explosion' | 'arena';

export default function Relief() {
  const { t } = useI18n();
  const R = t.relief;
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<ReliefEngine | null>(null);
  const [gl, setGl] = useState<'wait' | 'ok' | 'none'>('wait');
  const [tab, setTab] = useState<Tab>('free');
  const [tool, setTool] = useState<ToolId>('grab');
  const [char, setChar] = useState<CharacterParams>(DEFAULT_CHARACTER);
  const [stats, setStats] = useState<EngineStats | null>(null);
  const [sound, setSound] = useState(true);
  const [fx, setFx] = useState(true);
  const [quality, setQuality] = useState<'auto' | 'high' | 'low'>('auto');
  const [facePreview, setFacePreview] = useState('');
  const [faceScale, setFaceScale] = useState(1);
  const [faceX, setFaceX] = useState(0);
  const [faceY, setFaceY] = useState(0);
  const [arenaScore, setArenaScore] = useState(0);
  const [arenaHits, setArenaHits] = useState(0);
  useEffect(() => () => { if (facePreview) URL.revokeObjectURL(facePreview); }, [facePreview]);

  useEffect(() => {
    const probe = document.createElement('canvas');
    if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) { setGl('none'); return; }
    try {
      const e = new ReliefEngine(host.current!, prefersReducedMotion(), DEFAULT_CHARACTER);
      e.rememberParams(DEFAULT_CHARACTER);
      e.onStats = setStats;
      e.onArenaScore = (points) => { setArenaScore((v) => v + points); setArenaHits((v) => v + 1); };
      engine.current = e;
      (window as unknown as { __relief?: ReliefEngine }).__relief = e; // для E2E-проверки физики
      setGl('ok');
    } catch {
      setGl('none');
    }
    return () => { engine.current?.dispose(); engine.current = null; };
  }, []);

  const applyChar = (p: CharacterParams) => {
    setChar(p);
    engine.current?.rememberParams(p);
    engine.current?.setCharacter(p);
  };
  const pickTab = (x: Tab) => {
    setTab(x);
    const mode: Mode = x === 'lab' ? 'lab' : x === 'relax' ? 'relax' : x === 'scene' ? 'scene' : 'free';
    engine.current?.setMode(mode);
    engine.current?.setArenaMode(x === 'arena');
  };
  const pickTool = (x: ToolId) => { setTool(x); if (engine.current) engine.current.tool = x; };

  const tools = TOOLS.filter((x) => tab === 'relax' ? ['grab', 'feather', 'bubbles', 'hearts', 'plush'].includes(x.id) : tab === 'explosion' ? ['confetti', 'hearts', 'slowmo', 'seam'].includes(x.id) : true);

  return (
    <div className="relief">
      <header className="relief-head wrap">
        <div>
          <h1>{R.title}</h1>
          <p className="relief-sub">{R.subtitle}</p>
        </div>
        <p className="relief-intro">{R.intro}</p>
      </header>

      <div className="wrap">
        <div className="relief-tabs" role="tablist" aria-label={R.title}>
          {(['free', 'creator', 'arena', 'lab', 'explosion', 'relax', 'scene'] as Tab[]).map((x) => (
            <button key={x} role="tab" type="button" aria-selected={tab === x} onClick={() => pickTab(x)}>{R.modes[x]}</button>
          ))}
        </div>

        <div className={`relief-grid${tab === 'creator' ? ' with-side' : ''}${tab === 'lab' || tab === 'relax' || tab === 'scene' || tab === 'explosion' || tab === 'arena' ? ' with-side narrow' : ''}`}>
          <div className="relief-stage">
            <div className="relief-host" ref={host} />
            {gl === 'none' && <div className="relief-nogl" role="alert">{R.noGl}</div>}
            {gl === 'ok' && (
              <>
                <div className="glass relief-card">
                  <b>{char.name || '—'}</b>
                  {char.role !== 'none' && <span>{R.roles[char.role]}</span>}
                </div>
                <div className="glass relief-ctrl" role="group" aria-label={R.quality}>
                  <button type="button" aria-pressed={sound} onClick={() => { setSound(!sound); engine.current?.audio.setEnabled(!sound); if (!sound && tab === 'relax') engine.current?.audio.startMusic(); }}>{R.sound}</button>
                  <button type="button" aria-pressed={fx} onClick={() => { setFx(!fx); engine.current?.setEffects(!fx); }}>{R.effects}</button>
                  <select aria-label={R.quality} value={quality} onChange={(e) => { const q = e.target.value as typeof quality; setQuality(q); engine.current?.setQuality(q); }}>
                    <option value="auto">{R.qAuto}</option><option value="high">{R.qHigh}</option><option value="low">{R.qLow}</option>
                  </select>
                  <button type="button" onClick={() => engine.current?.reset()}>{R.reset}</button>
                </div>
                {stats && (
                  <div className="glass relief-calm" aria-label={`${R.calm}: ${stats.calm}%`}>
                    <span>{R.calm}</span>
                    <span className="meter" aria-hidden="true"><i style={{ width: `${stats.calm}%` }} /></span>
                    <span className="fps">{stats.fps} fps · {stats.quality === 'high' ? R.qHigh : R.qLow}</span>
                  </div>
                )}
                {tab !== 'creator' && tab !== 'scene' && (
                  <div className="glass relief-tools" role="toolbar" aria-label={R.hint}>
                    {tools.map((x) => (
                      <button key={x.id} type="button" aria-pressed={tool === x.id} title={`${R.tools[x.id]} · ${R.cats[x.cat]}`} onClick={() => pickTool(x.id)}>
                        <ToolIcon id={x.id} /><span>{R.tools[x.id]}</span>
                      </button>
                    ))}
                    <button type="button" className="relief-apply" onClick={() => engine.current?.throwSelected()}>{R.throw}</button>
                  </div>
                )}
                {tab === 'relax' && !prefersReducedMotion() && <Breath />}
              </>
            )}
          </div>

          {tab === 'creator' && <Creator value={char} onApply={applyChar} onFace={(f) => engine.current?.setFace(f)} onFaceTransform={(s, x, y) => engine.current?.setFaceTransform(s, x, y)} onClearFace={() => engine.current?.clearFace()} facePreview={facePreview} setFacePreview={setFacePreview} faceScale={faceScale} setFaceScale={setFaceScale} faceX={faceX} setFaceX={setFaceX} faceY={faceY} setFaceY={setFaceY} />}
          {tab === 'lab' && <Lab engine={engine.current} />}
          {tab === 'explosion' && <ExplosionSide engine={engine.current} />}
          {tab === 'arena' && <ArenaSide score={arenaScore} hits={arenaHits} onReset={() => { setArenaScore(0); setArenaHits(0); engine.current?.resetArena(); }} onCreate={() => pickTab('creator')} />}
          {tab === 'relax' && (
            <aside className="relief-side glass-light">
              <p>{R.relax.text}</p>
              <p className="muted small">{R.hint}</p>
            </aside>
          )}
          {tab === 'scene' && <SceneSide engine={engine.current} char={char} onApply={applyChar} />}
        </div>
        <p className="muted small relief-hint">{R.hint}</p>
      </div>
    </div>
  );
}

function Breath() {
  const { t } = useI18n();
  const [phase, setPhase] = useState<'in' | 'out'>('in');
  useEffect(() => {
    let alive = true;
    const cycle = (p: 'in' | 'out') => { if (!alive) return; setPhase(p); setTimeout(() => cycle(p === 'in' ? 'out' : 'in'), p === 'in' ? 4000 : 6000); };
    cycle('in');
    return () => { alive = false; };
  }, []);
  return <div className={`breath ${phase}`} aria-live="polite"><span>{phase === 'in' ? t.relief.relax.inhale : t.relief.relax.exhale}</span></div>;
}

function ArenaSide({ score, hits, onReset, onCreate }: { score: number; hits: number; onReset: () => void; onCreate: () => void }) {
  const { t } = useI18n(); const A = t.relief.arena;
  return <aside className="relief-side glass-light arena-side">
    <span className="arena-kicker">NAMYS · BLUE ARENA</span><h2>{A.title}</h2><p>{A.text}</p>
    <div className="arena-score"><div><small>{A.score}</small><strong>{score}</strong></div><div><small>{A.hits}</small><strong>{hits}</strong></div></div>
    <p className="arena-tip">{A.tip}</p><button type="button" className="btn primary arena-strike" onClick={onReset}>{A.restart}</button>
    <hr/><p className="small muted">{A.faceNote}</p><button type="button" className="btn ghost" onClick={onCreate}>{A.faceButton}</button><p className="hint">{A.note}</p>
  </aside>;
}

function ExplosionSide({ engine }: { engine: ReliefEngine | null }) {
  const { t } = useI18n();
  const X = t.relief.explosion;
  const fire = (tool: ToolId) => { if (!engine) return; engine.tool = tool; engine.throwSelected(); };
  return (
    <aside className="relief-side glass-light">
      <h2>{X.title}</h2>
      <p>{X.text}</p>
      <div className="row-btns">
        <button type="button" className="btn primary small" onClick={() => fire('confetti')}>{X.confetti}</button>
        <button type="button" className="btn ghost small" onClick={() => fire('hearts')}>{X.hearts}</button>
        <button type="button" className="btn ghost small" onClick={() => fire('slowmo')}>{X.slowmo}</button>
        <button type="button" className="btn ghost small" onClick={() => fire('seam')}>{X.seam}</button>
      </div>
    </aside>
  );
}

function Lab({ engine }: { engine: ReliefEngine | null }) {
  const { t } = useI18n();
  const L = t.relief.lab;
  const [g, setG] = useState(-9.8);
  const [ts, setTs] = useState(1);
  const [b, setB] = useState(0.35);
  const [w, setW] = useState(0);
  return (
    <aside className="relief-side glass-light">
      <label className="slider"><span>{L.gravity}: {g.toFixed(1)}</span><input type="range" min={-20} max={3} step={0.1} value={g} onChange={(e) => { const v = +e.target.value; setG(v); engine?.setGravity(v); }} /></label>
      <label className="slider"><span>{L.time}: ×{ts.toFixed(2)}</span><input type="range" min={0.1} max={2} step={0.05} value={ts} onChange={(e) => { const v = +e.target.value; setTs(v); engine?.setTimeScale(v); }} /></label>
      <label className="slider"><span>{L.bounce}: {b.toFixed(2)}</span><input type="range" min={0} max={0.98} step={0.02} value={b} onChange={(e) => { const v = +e.target.value; setB(v); engine?.setBounciness(v); }} /></label>
      <label className="slider"><span>{L.wind}: {w.toFixed(1)}</span><input type="range" min={-6} max={6} step={0.1} value={w} onChange={(e) => { const v = +e.target.value; setW(v); engine?.setWind(v); }} /></label>
      <div className="row-btns">
        <button type="button" className="btn ghost small" onClick={() => { setG(0); engine?.setGravity(0); }}>{L.zeroG}</button>
        <button type="button" className="btn ghost small" onClick={() => { setG(-9.8); setTs(1); setW(0); engine?.setGravity(-9.82); engine?.setTimeScale(1); engine?.setWind(0); }}>{L.normal}</button>
      </div>
    </aside>
  );
}

function SceneSide({ engine, char, onApply }: { engine: ReliefEngine | null; char: CharacterParams; onApply: (p: CharacterParams) => void }) {
  const { t } = useI18n();
  const [env, setEnv] = useState<EnvId>('studio');
  return (
    <aside className="relief-side glass-light">
      <div className="env-grid" role="radiogroup" aria-label={t.relief.modes.scene}>
        {(['studio', 'park', 'space', 'beach'] as EnvId[]).map((x) => (
          <button key={x} type="button" role="radio" aria-checked={env === x} className={`env env-${x}`} onClick={() => { setEnv(x); engine?.setEnv(x); }}>{t.relief.envs[x]}</button>
        ))}
      </div>
      <label className="field"><span className="lbl">{t.relief.cr.hat}</span>
        <select value={char.hat} onChange={(e) => onApply({ ...char, hat: e.target.value as CharacterParams['hat'] })}>
          {Object.entries(t.relief.hats).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></label>
      <label className="check"><input type="checkbox" checked={char.glasses} onChange={(e) => onApply({ ...char, glasses: e.target.checked })} /><span>{t.relief.cr.glasses}</span></label>
    </aside>
  );
}

function Creator({ value, onApply, onFace, onFaceTransform, onClearFace, facePreview, setFacePreview, faceScale, setFaceScale, faceX, setFaceX, faceY, setFaceY }: { value: CharacterParams; onApply: (p: CharacterParams) => void; onFace: (f: File) => void; onFaceTransform: (scale: number, x: number, y: number) => void; onClearFace: () => void; facePreview: string; setFacePreview: (v: string) => void; faceScale: number; setFaceScale: (v: number) => void; faceX: number; setFaceX: (v: number) => void; faceY: number; setFaceY: (v: number) => void }) {
  const { t } = useI18n();
  const C = t.relief.cr;
  const [p, setP] = useState(value);
  const [desc, setDesc] = useState('');
  const [ai, setAi] = useState<{ enabled: boolean } | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [img, setImg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { fetch('/api/v1/relief/ai', { cache: 'no-store' }).then((r) => r.json()).then(setAi).catch(() => setAi({ enabled: false })); }, []);
  const set = <K extends keyof CharacterParams>(k: K, v: CharacterParams[K]) => setP((x) => ({ ...x, [k]: v }));

  async function generate() {
    setErr(''); setBusy(true); setImg('');
    try {
      const r = await fetch('/api/v1/relief/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description: desc, style: p.style, consent: true }), cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.error === 'real_person' ? C.realPerson : j.error === 'not_configured' ? C.aiOff : C.aiErr); return; }
      setImg(j.image);
      setP((x) => paramsFromText(desc, x));
    } catch { setErr(C.aiErr); } finally { setBusy(false); }
  }

  const colorField = (k: 'skin' | 'hairColor' | 'outfit' | 'accent' | 'pants' | 'shoes') => (
    <label className="swatch"><input type="color" value={p[k]} onChange={(e) => set(k, e.target.value)} /><span>{C[k]}</span></label>
  );
  const sel = <K extends 'species' | 'hair' | 'expression' | 'style' | 'hat' | 'role'>(k: K, label: string, opts: Record<string, string>) => (
    <label className="field"><span className="lbl">{label}</span>
      <select value={p[k] as string} onChange={(e) => set(k, e.target.value as CharacterParams[K])}>
        {Object.entries(opts).map(([key, v]) => <option key={key} value={key}>{v}</option>)}
      </select></label>
  );

  return (
    <aside className="relief-side glass-light creator">
      <p className="small muted">{C.fictional}</p>
      <h2>{C.templates}</h2>
      <div className="tpl-grid">
        {TEMPLATES.map((tp) => (
          <button key={tp.name} type="button" className="tpl" onClick={() => { setP(tp); onApply(tp); }} style={{ ['--c1' as string]: tp.outfit, ['--c2' as string]: tp.hairColor }}>
            <span className="dot" aria-hidden="true" />{tp.name}
          </button>
        ))}
      </div>

      <div className="row2">
        <label className="field"><span className="lbl">{C.name}</span><input type="text" maxLength={20} value={p.name} onChange={(e) => set('name', e.target.value.replace(/[^\p{L}\p{N} \-]/gu, ''))} /></label>
        {sel('role', C.role, Object.fromEntries(ROLES.map((r) => [r, t.relief.roles[r]])))}
        {sel('species', C.species, t.relief.species)}
        {sel('hair', C.hair, t.relief.hairs)}
        {sel('expression', C.expression, t.relief.expressions)}
        {sel('style', C.style, t.relief.styles)}
        {sel('hat', C.hat, t.relief.hats)}
        <label className="check" style={{ alignSelf: 'end', marginBottom: 20 }}><input type="checkbox" checked={p.glasses} onChange={(e) => set('glasses', e.target.checked)} /><span>{C.glasses}</span></label>
      </div>
      <fieldset className="swatches"><legend>{C.colors}</legend>
        {colorField('skin')}{colorField('hairColor')}{colorField('outfit')}{colorField('accent')}{colorField('pants')}{colorField('shoes')}
      </fieldset>
      <label className="field face-upload"><span className="lbl">{C.facePhoto}</span><input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 8 * 1024 * 1024) { setErr(C.faceTooLarge); return; } const url = URL.createObjectURL(f); setFacePreview(url); setFaceScale(1); setFaceX(0); setFaceY(0); onFaceTransform(1, 0, 0); onFace(f); }} /></label>
      {facePreview && <><div className="face-preview"><img src={facePreview} alt={C.facePhoto} /><button type="button" className="btn ghost small" onClick={() => { setFacePreview(''); setFaceScale(1); setFaceX(0); setFaceY(0); onClearFace(); }}>{C.removeFace}</button></div><label className="slider"><span>{C.faceZoom}: ×{faceScale.toFixed(2)}</span><input type="range" min="1" max="2.5" step="0.05" value={faceScale} onChange={(e) => { const v = +e.target.value; setFaceScale(v); onFaceTransform(v, faceX, faceY); }} /></label><label className="slider"><span>{C.faceHorizontal}: {faceX.toFixed(1)}</span><input type="range" min="-1" max="1" step="0.05" value={faceX} onChange={(e) => { const v = +e.target.value; setFaceX(v); onFaceTransform(faceScale, v, faceY); }} /></label><label className="slider"><span>{C.faceVertical}: {faceY.toFixed(1)}</span><input type="range" min="-1" max="1" step="0.05" value={faceY} onChange={(e) => { const v = +e.target.value; setFaceY(v); onFaceTransform(faceScale, faceX, v); }} /></label></>}
      <p className="hint">{C.facePrivacy}</p>
      <button type="button" className="btn primary" onClick={() => onApply(p)}>{C.apply}</button>

      <hr />
      <label className="field"><span className="lbl">{C.describe}</span>
        <textarea value={desc} maxLength={400} onChange={(e) => setDesc(e.target.value)} rows={3} aria-describedby="desc-h" />
        <span className="hint" id="desc-h">{C.describeHint}</span></label>
      <button type="button" className="btn ghost" disabled={desc.trim().length < 3} onClick={() => { const n = paramsFromText(desc, p); setP(n); onApply(n); }}>{C.local}</button>
      <p className="hint">{C.localNote}</p>

      <div className="ai-box">
        <b>{C.ai}</b>
        {ai && !ai.enabled ? <p className="notice warn small">{C.aiOff}</p> : (
          <>
            <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span className="small">{C.aiConsent}</span></label>
            <button type="button" className="btn primary" disabled={!ai?.enabled || !consent || busy || desc.trim().length < 3} onClick={generate}>{busy ? C.aiBusy : C.ai}</button>
          </>
        )}
        {err && <p className="field-error" role="alert">{err}</p>}
        {img && (
          <figure className="ai-result">
            <img src={img} alt={C.aiResult} />
            <figcaption className="hint">{C.aiNote}</figcaption>
            <div className="row-btns">
              <button type="button" className="btn primary small" onClick={() => onApply(p)}>{C.aiUse}</button>
              <button type="button" className="btn ghost small" onClick={() => setImg('')}>{C.aiEdit}</button>
            </div>
          </figure>
        )}
      </div>
    </aside>
  );
}
