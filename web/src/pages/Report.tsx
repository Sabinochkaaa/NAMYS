import { useEffect, useRef, useState } from 'react';
import { speak, speechSupported, spellOut } from '../lib/a11y';
import { Link, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import { freshConfig, useConfig } from '../config';
import { api, ApiError, solvePow, uploadFile } from '../lib/api';
import { deriveReporter, generateCode, generatePhrase, ready, sealJson, toB64 } from '../lib/crypto';
import { formatSize, stripOnDevice } from '../lib/files';
import { onWipe } from '../lib/memory';
import { isTelegram, openExternal } from '../lib/telegram';
import { makeMemo } from '../lib/memo';
import { ACCEPT, ALLOWED_EXT, CATEGORIES, REGIONS } from '../constants';
import { bridge } from '../lib/voiceBridge';

/*
 * Подача обращения (ТЗ v2.0, п. 4.1): вводная → 4 шага → сводка → код и фраза.
 * Черновик живёт только в памяти этого компонента: без localStorage/sessionStorage/IndexedDB.
 */
type Mode = 'anonymous' | 'confidential' | 'open';
interface Draft {
  category: string; sphere: string; org: string; region: string; city: string; period: string;
  description: string; persons: string; links: string;
  anonymity: Mode; contactName: string; contact: string; consent: boolean; legal: boolean;
}
const EMPTY: Draft = {
  category: '', sphere: 'other', org: '', region: '', city: '', period: '', description: '', persons: '', links: '',
  anonymity: 'anonymous', contactName: '', contact: '', consent: false, legal: false,
};
interface RefItem { kind: string; key: string; label_ru: string; label_kk: string }
type Errors = Partial<Record<keyof Draft | 'files', string>>;
interface FileItem { id: string; file: File; state: 'ready' | 'uploading' | 'ok' | 'error'; progress: number; error?: string }
interface Submitted { code: string; phrase: string; uploadToken: string }

export default function Report() {
  const { t, lang } = useI18n();
  const cfg = useConfig();
  const [started, setStarted] = useState(false);
  const [d, setD] = useState<Draft>(() => {
    const r = new URLSearchParams(location.search).get('region');
    return r && REGIONS.includes(r) ? { ...EMPTY, region: r } : EMPTY;
  });
  const [step, setStep] = useState(1); // 5 — сводка
  const [errors, setErrors] = useState<Errors>({});
  const [files, setFiles] = useState<FileItem[]>([]);
  const [busy, setBusy] = useState('');
  const [formError, setFormError] = useState('');
  const [submitted, setSubmitted] = useState<Submitted | null>(null);
  const [spheres, setSpheres] = useState<RefItem[]>([]);
  const attempt = useRef<{ code: string; phrase: string } | null>(null);
  const top = useRef<HTMLHeadingElement>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { setD((p) => ({ ...p, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };

  useEffect(() => onWipe(() => { setD(EMPTY); setFiles([]); setSubmitted(null); attempt.current = null; }), []);
  useEffect(() => {
    api<{ items: RefItem[] }>('/api/v1/reference').then((r) => setSpheres(r.items.filter((i) => i.kind === 'sphere'))).catch(() => {});
  }, []);
  useEffect(() => { if (started) top.current?.focus(); }, [step, started, submitted]);
  // предупреждение о потере введённого при закрытии вкладки
  useEffect(() => {
    if (!started || submitted) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [started, submitted]);

  const maxFiles = cfg?.maxFiles ?? 10;
  const maxMb = cfg?.maxFileMb ?? 20;
  const label = (i: RefItem) => (lang === 'kk' ? i.label_kk : i.label_ru);
  const sphereLabel = (k: string) => { const i = spheres.find((x) => x.key === k); return i ? label(i) : k; };
  const links = () => d.links.split('\n').map((s) => s.trim()).filter(Boolean);

  function validate(s: number): Errors {
    const e: Errors = {};
    if (s === 1 && !d.category) e.category = t.form.err.category;
    if (s === 2) {
      if (!d.region) e.region = t.form.err.region;
      const n = d.description.trim().length;
      if (n < 50 || n > 5000) e.description = t.form.err.desc;
    }
    if (s === 3 && links().some((l) => !/^https:\/\/[^\s]+$/i.test(l))) e.links = t.form.s3.badLink;
    if (s === 4) {
      if (d.anonymity !== 'anonymous' && d.contact.trim().length < 5) e.contact = t.form.err.contact;
      if (d.anonymity === 'open' && d.contactName.trim().length < 2) e.contactName = t.form.err.name;
      if (d.anonymity !== 'anonymous' && !d.consent) e.consent = t.form.err.consent;
      if (!d.legal) e.legal = t.form.err.legal;
    }
    return e;
  }
  function go(to: number) {
    if (to > step) {
      for (let s = step; s < to; s++) {
        const e = validate(s);
        if (Object.keys(e).length) { setErrors(e); setStep(s); return; }
      }
    }
    setErrors({});
    setStep(to);
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    const add: FileItem[] = [];
    const errs: string[] = [];
    for (const f of Array.from(list)) {
      if (files.length + add.length >= maxFiles) { errs.push(t.form.s3.tooMany(maxFiles)); break; }
      if (!ALLOWED_EXT.test(f.name)) { errs.push(t.form.s3.badType(f.name)); continue; }
      if (f.size > maxMb * 1024 * 1024) { errs.push(t.form.s3.tooBig(f.name, maxMb)); continue; }
      add.push({ id: crypto.randomUUID(), file: f, state: 'ready', progress: 0 });
    }
    setFiles((p) => [...p, ...add]);
    setErrors((e) => ({ ...e, files: errs.join(' · ') || undefined }));
  }

  async function uploadAll(token: string, items: FileItem[]) {
    for (const item of items) {
      setFiles((p) => p.map((x) => (x.id === item.id ? { ...x, state: 'uploading', progress: 0, error: undefined } : x)));
      try {
        const clean = await stripOnDevice(item.file);
        await uploadFile('/api/v1/reports/files', clean.blob, clean.name, { 'x-upload-token': token },
          (p) => setFiles((ps) => ps.map((x) => (x.id === item.id ? { ...x, progress: p } : x))));
        setFiles((p) => p.map((x) => (x.id === item.id ? { ...x, state: 'ok', progress: 1 } : x)));
      } catch (ex) {
        const code = (ex as ApiError).code;
        setFiles((p) => p.map((x) => (x.id === item.id ? { ...x, state: 'error', error: t.form.fileErrors[code] ?? t.form.fileErrors.network } : x)));
      }
    }
  }

  async function submit() {
    const e = validate(4);
    if (Object.keys(e).length) { setErrors(e); setStep(4); return; }
    setFormError('');
    try {
      const conf = await freshConfig();
      if (!conf.keys.reports || (d.anonymity !== 'anonymous' && !conf.keys.contacts)) { setFormError(t.errors.not_configured); return; }
      setBusy(t.form.sending.pow);
      const { challenge, difficulty } = await api('/api/v1/pow');
      const nonce = await solvePow(challenge, difficulty);
      setBusy(t.form.sending.keys);
      await ready();
      const body = { org: d.org.trim(), city: d.city.trim(), description: d.description.trim(), persons: d.persons.trim(), links: links().slice(0, 20) };
      const contact = d.anonymity === 'anonymous' ? null : { name: d.contactName.trim(), contact: d.contact.trim() };

      let token = '';
      // код и фраза создаются один раз: повтор после сбоя сети отправляет те же значения (идемпотентность)
      for (let i = 0; i < 3 && !token; i++) {
        attempt.current ??= { code: generateCode(), phrase: generatePhrase() };
        const keys = await deriveReporter(attempt.current.code, attempt.current.phrase);
        setBusy(t.form.sending.send);
        try {
          const r = await api('/api/v1/reports', {
            body: {
              code: attempt.current.code, authSecret: keys.authSecret, reporterPk: toB64(keys.publicKey),
              category: d.category, sphere: d.sphere, region: d.region, eventPeriod: d.period.trim() || null,
              anonymity: d.anonymity, consentVersion: conf.consentVersion, lang,
              bodyCt: sealJson(body, conf.keys.reports),
              contactCt: contact ? sealJson(contact, conf.keys.contacts!) : null,
              pow: { challenge, nonce },
            },
          });
          token = r.uploadToken;
        } catch (ex) {
          if (ex instanceof ApiError && ex.code === 'code_taken') { attempt.current = null; continue; }
          throw ex;
        } finally {
          keys.privateKey.fill(0);
        }
      }
      if (!token || !attempt.current) throw new ApiError(0, 'generic');
      const sub = { ...attempt.current, uploadToken: token };
      setD(EMPTY);
      setSubmitted(sub); // экран с кодом показываем сразу; файлы догружаются с прогрессом
      setBusy('');
      if (files.length) await uploadAll(token, files.filter((f) => f.state !== 'ok'));
    } catch (ex) {
      const c = (ex as ApiError).code;
      setFormError(t.errors[c] ?? t.errors.generic);
    } finally {
      setBusy('');
    }
  }

  // голосовой помощник видит состояние формы и может её заполнять (только в этой вкладке, в памяти)
  useEffect(() => {
    bridge.current = {
      started, step, busy, formError, errors: errors as Record<string, string | undefined>, draft: d,
      submitted: submitted ? { code: submitted.code, phrase: submitted.phrase } : null,
      start: () => setStarted(true),
      set: (k, v) => set(k as keyof Draft, v as never),
      go, submit: () => { void submit(); },
    };
  });
  useEffect(() => () => { bridge.current = null; }, []);

  if (submitted) {
    return <DoneScreen sub={submitted} files={files} onRetry={(items) => uploadAll(submitted.uploadToken, items)} headingRef={top} />;
  }

  const fieldProps = (k: keyof Draft) => ({
    id: `f-${k}`,
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': [`h-${k}`, errors[k] ? `e-${k}` : ''].filter(Boolean).join(' '),
  });
  const Err = ({ k }: { k: keyof Draft }) => (errors[k] ? <p className="field-error" id={`e-${k}`}>{errors[k]}</p> : null);

  if (!started) {
    return (
      <div className="wrap page page-narrow">
        <h1 ref={top} tabIndex={-1} style={{ fontSize: 'clamp(30px,4vw,44px)', marginBottom: 20 }}>{t.form.intro.title}</h1>
        {isTelegram() && (
          <div className="notice warn" role="note">
            <p style={{ margin: '0 0 8px' }}>{t.form.intro.tg}</p>
            <button type="button" className="btn ghost small" onClick={() => openExternal(location.origin + '/report')}>{t.form.intro.tgOpen}</button>
          </div>
        )}
        <div className="panel">
          <ul style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 10 }}>{t.form.intro.points.map((p) => <li key={p}>{p}</li>)}</ul>
          <div className="form-actions">
            <Link to="/limits" className="btn ghost">{t.form.intro.limits}</Link>
            <button type="button" className="btn primary" onClick={() => setStarted(true)}>{t.form.intro.start}</button>
          </div>
        </div>
      </div>
    );
  }

  const stepTitles = [t.form.s1.title, t.form.s2.title, t.form.s3.title, t.form.s4.title, t.form.review.title];
  return (
    <div className="wrap page page-narrow">
      <ol className="stepper" aria-label={t.form.title}>
        {t.form.steps.map((s, i) => (
          <li key={s} aria-current={step === i + 1 ? 'step' : undefined} className={step > i + 1 ? 'done' : ''}><span>{s}</span></li>
        ))}
      </ol>
      <p className="muted small" style={{ margin: '0 0 6px' }}>{step <= 4 ? t.form.stepOf(step) : ''}</p>
      <h1 ref={top} tabIndex={-1} style={{ fontSize: 'clamp(28px,3.6vw,40px)', marginBottom: 20 }}>{stepTitles[step - 1]}</h1>
      <p className="sr-only" aria-live="polite">{step <= 4 ? t.a11y.step(step, 4, stepTitles[step - 1]) : stepTitles[step - 1]}</p>

      {formError && <div className="notice error" role="alert">{formError}</div>}

      <form className="panel" onSubmit={(e) => { e.preventDefault(); if (step < 5) go(step + 1); else submit(); }} noValidate>
        {step === 1 && (
          <fieldset aria-describedby="h-category">
            <legend className="sr-only">{t.form.steps[0]}</legend>
            <p className="hint" id="h-category" style={{ marginBottom: 14 }}>{t.form.s1.hint}</p>
            <div className="choices">
              {CATEGORIES.map((c) => (
                <label className="choice" key={c}>
                  <input type="radio" name="category" value={c} checked={d.category === c} onChange={() => set('category', c)} />
                  <span><b>{t.categories[c][0]}</b><span>{t.categories[c][1]}</span></span>
                </label>
              ))}
            </div>
            <Err k="category" />
          </fieldset>
        )}

        {step === 2 && (
          <>
            <div className="row2">
              <div className="field">
                <label htmlFor="f-sphere">{t.form.s2.sphere}</label>
                <select {...fieldProps('sphere')} value={d.sphere} onChange={(e) => set('sphere', e.target.value)}>
                  {spheres.length ? spheres.map((s) => <option key={s.key} value={s.key}>{label(s)}</option>) : <option value="other">—</option>}
                </select>
                <span id="h-sphere" hidden />
              </div>
              <div className="field">
                <label htmlFor="f-region">{t.form.s2.region}</label>
                <select {...fieldProps('region')} value={d.region} onChange={(e) => set('region', e.target.value)} required>
                  <option value="">{t.form.s2.regionPick}</option>
                  {REGIONS.map((r) => <option key={r} value={r}>{t.regions[r]}</option>)}
                </select>
                <span id="h-region" hidden />
                <Err k="region" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="f-org">{t.form.s2.org}</label>
              <input type="text" spellCheck={false} {...fieldProps('org')} value={d.org} maxLength={200} onChange={(e) => set('org', e.target.value)} autoComplete="off" />
              <p className="hint" id="h-org">{t.form.s2.orgHint}</p>
            </div>
            <div className="row2">
              <div className="field">
                <label htmlFor="f-city">{t.form.s2.city}</label>
                <input type="text" spellCheck={false} {...fieldProps('city')} value={d.city} maxLength={100} onChange={(e) => set('city', e.target.value)} autoComplete="off" />
                <p className="hint" id="h-city">{t.form.s2.cityHint}</p>
              </div>
              <div className="field">
                <label htmlFor="f-period">{t.form.s2.period}</label>
                <input type="text" spellCheck={false} {...fieldProps('period')} value={d.period} maxLength={40} onChange={(e) => set('period', e.target.value)} autoComplete="off" />
                <p className="hint" id="h-period">{t.form.s2.periodHint}</p>
              </div>
            </div>
            <div className="field">
              <label htmlFor="f-description">{t.form.s2.desc}</label>
              <p className="hint" id="h-description">{t.form.s2.descHint}</p>
              <textarea spellCheck={false} autoCorrect="off" {...fieldProps('description')} value={d.description} maxLength={5000} onChange={(e) => set('description', e.target.value)} required />
              <span className="counter" aria-live="polite">{t.form.s2.count(d.description.trim().length)}</span>
              <Err k="description" />
            </div>
            <div className="field">
              <label htmlFor="f-persons">{t.form.s2.persons}</label>
              <p className="hint" id="h-persons">{t.form.s2.personsHint}</p>
              <textarea spellCheck={false} autoCorrect="off" {...fieldProps('persons')} value={d.persons} maxLength={2000} style={{ minHeight: 90 }} onChange={(e) => set('persons', e.target.value)} />
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <p>{t.form.s3.lead}</p>
            <div className="notice warn" role="note">{t.form.s3.warn}</div>
            <div className="notice info" role="note"><ul style={{ margin: 0 }}><li>{t.simple.signVideo}</li><li>{t.simple.voice}</li></ul></div>
            <div className="drop">
              <label className="btn ghost" htmlFor="f-files" style={{ cursor: 'pointer' }}>{t.form.s3.pick}</label>
              <input id="f-files" type="file" multiple accept={ACCEPT} className="sr-only" aria-describedby="h-files"
                onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
              <p className="hint" id="h-files" style={{ marginTop: 10 }}>{t.form.s3.formats(maxFiles, maxMb)}</p>
            </div>
            {errors.files && <p className="field-error" role="alert">{errors.files}</p>}
            {files.length > 0 && (
              <ul className="files">
                {files.map((f) => (
                  <li key={f.id}>
                    <span>{f.file.name}<br /><span className="meta">{formatSize(f.file.size, lang)}</span></span>
                    <button type="button" className="linkbtn" onClick={() => setFiles((p) => p.filter((x) => x.id !== f.id))} aria-label={`${t.form.s3.remove}: ${f.file.name}`}>{t.form.s3.remove}</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="field" style={{ marginTop: 24 }}>
              <label htmlFor="f-links">{t.form.s3.links}</label>
              <p className="hint" id="h-links">{t.form.s3.linksHint}</p>
              <textarea spellCheck={false} autoCorrect="off" {...fieldProps('links')} value={d.links} style={{ minHeight: 90 }} onChange={(e) => set('links', e.target.value)} placeholder="https://" />
              <Err k="links" />
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <fieldset>
              <legend>{t.form.s4.title}</legend>
              <div className="choices" style={{ marginTop: 12 }}>
                {(['anonymous', 'confidential', 'open'] as Mode[]).map((m) => (
                  <label className="choice" key={m}>
                    <input type="radio" name="mode" value={m} checked={d.anonymity === m} onChange={() => { set('anonymity', m); set('consent', false); }} />
                    <span><b>{t.form.s4.modes[m][0]}</b><span>{t.form.s4.modes[m][1]}</span></span>
                  </label>
                ))}
              </div>
              <p className="hint" style={{ marginTop: 10 }}>{t.form.s4.modeNote}</p>
            </fieldset>
            {d.anonymity !== 'anonymous' && (
              <div className="notice info">
                <b>{d.anonymity === 'open' ? t.form.s4.openTitle : t.form.s4.confTitle}</b>
                <ul>{(d.anonymity === 'open' ? t.form.s4.openPoints : t.form.s4.confPoints).map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            )}
            {d.anonymity !== 'anonymous' && (
              <div className="row2">
                <div className="field">
                  <label htmlFor="f-contactName">{t.form.s4.contactName}</label>
                  <input type="text" spellCheck={false} {...fieldProps('contactName')} value={d.contactName} maxLength={120} onChange={(e) => set('contactName', e.target.value)} autoComplete="off" />
                  <span id="h-contactName" hidden />
                  <Err k="contactName" />
                </div>
                <div className="field">
                  <label htmlFor="f-contact">{t.form.s4.contact}</label>
                  <input type="text" spellCheck={false} {...fieldProps('contact')} value={d.contact} maxLength={200} onChange={(e) => set('contact', e.target.value)} autoComplete="off" />
                  <span id="h-contact" hidden />
                  <Err k="contact" />
                </div>
              </div>
            )}
            {d.anonymity !== 'anonymous' && (
              <div className="field">
                <label className="check"><input type="checkbox" {...fieldProps('consent')} checked={d.consent} onChange={(e) => set('consent', e.target.checked)} /><span>{d.anonymity === 'open' ? t.form.s4.consent : t.form.s4.consentConf}</span></label>
                <span id="h-consent" hidden />
                <Err k="consent" />
              </div>
            )}
            <div className="field">
              <label className="check"><input type="checkbox" {...fieldProps('legal')} checked={d.legal} onChange={(e) => set('legal', e.target.checked)} /><span>{t.form.s4.legal} <span className="muted small">{t.form.s4.legalDraft}</span></span></label>
              <span id="h-legal" hidden />
              <Err k="legal" />
            </div>
            <p className="hint"><b>{t.form.s4.powTitle}.</b> {t.form.s4.powText}</p>
          </>
        )}

        {step === 5 && (
          <div className="review">
            <dl>
              <dt>{t.form.steps[0]}</dt><dd>{t.categories[d.category]?.[0]}</dd><dd><button type="button" className="linkbtn" onClick={() => go(1)}>{t.edit}</button></dd>
              <dt>{t.form.s2.sphere} · {t.form.s2.region}</dt><dd>{sphereLabel(d.sphere)} · {t.regions[d.region]}{d.city ? `, ${d.city}` : ''}</dd><dd><button type="button" className="linkbtn" onClick={() => go(2)}>{t.edit}</button></dd>
              {d.org && <><dt>{t.form.s2.org}</dt><dd>{d.org}</dd><dd /></>}
              {d.period && <><dt>{t.form.s2.period}</dt><dd>{d.period}</dd><dd /></>}
              <dt>{t.form.s2.desc}</dt><dd>{d.description}</dd><dd><button type="button" className="linkbtn" onClick={() => go(2)}>{t.edit}</button></dd>
              {d.persons && <><dt>{t.form.s2.persons}</dt><dd>{d.persons}</dd><dd /></>}
              <dt>{t.form.steps[2]}</dt><dd>{files.length ? t.form.review.files(files.length) : t.form.review.noFiles}{links().length ? ` · ${links().length} URL` : ''}</dd><dd><button type="button" className="linkbtn" onClick={() => go(3)}>{t.edit}</button></dd>
              <dt>{t.form.s4.title}</dt><dd>{t.form.s4.modes[d.anonymity][0]}</dd><dd><button type="button" className="linkbtn" onClick={() => go(4)}>{t.edit}</button></dd>
            </dl>
            {files.some((f) => f.state === 'uploading') && <p>{t.loading}</p>}
          </div>
        )}

        <div className="form-actions">
          {step > 1 ? <button type="button" className="btn ghost" onClick={() => go(step - 1)} disabled={Boolean(busy)}>{t.back}</button> : <span />}
          <button type="submit" className="btn primary" disabled={Boolean(busy)} aria-busy={Boolean(busy)}>
            {busy ? <><span className="spinner" aria-hidden="true" /> {busy}</> : step < 4 ? t.next : step === 4 ? t.next : t.form.review.send}
          </button>
        </div>
        {busy && <p className="sr-only" role="status">{busy}</p>}
      </form>
    </div>
  );
}

function DoneScreen({ sub, files, onRetry, headingRef }: { sub: Submitted; files: FileItem[]; onRetry: (f: FileItem[]) => Promise<void>; headingRef: React.RefObject<HTMLHeadingElement | null> }) {
  const { t, lang } = useI18n();
  const nav = useNavigate();
  const [shown, setShown] = useState(true);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState('');
  const [pwd, setPwd] = useState('');
  const [retrying, setRetrying] = useState(false);
  const failed = files.filter((f) => f.state === 'error');
  const ok = files.filter((f) => f.state === 'ok').length;

  useEffect(() => {
    if (saved) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [saved]);

  const copy = async (v: string, k: string) => {
    try { await navigator.clipboard.writeText(v); setCopied(k); setTimeout(() => setCopied(''), 2000); } catch { /* недоступно — пользователь перепишет вручную */ }
  };
  const download = async () => {
    if (pwd.length < 8) return;
    const blob = await makeMemo(sub.code, sub.phrase, pwd);
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = 'namys-memo.namys';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setPwd('');
  };

  return (
    <div className="wrap page page-narrow">
      <h1 ref={headingRef} tabIndex={-1} style={{ fontSize: 'clamp(30px,4vw,44px)' }}>{t.done.title}</h1>
      <p className="muted" style={{ fontSize: 18, marginTop: 12 }}>{t.done.lead}</p>

      <div className={`secret${shown ? '' : ' hidden'}`}>
        <div>
          <span>{t.done.code}</span>
          <code aria-hidden={!shown}>{sub.code}</code>
          <div className="actions"><button type="button" className="btn ghost small" onClick={() => copy(sub.code, 'c')}>{copied === 'c' ? t.copied : t.copy}</button>
            {speechSupported() && <button type="button" className="btn ghost small" onClick={() => spellOut(sub.code, lang)}>{t.a11y.listenCode}</button>}</div>
        </div>
        <div>
          <span>{t.done.phrase}</span>
          <code aria-hidden={!shown}>{sub.phrase}</code>
          <div className="actions"><button type="button" className="btn ghost small" onClick={() => copy(sub.phrase, 'p')}>{copied === 'p' ? t.copied : t.copy}</button>
            {speechSupported() && <button type="button" className="btn ghost small" onClick={() => speak(sub.phrase, lang, { rate: 0.75 })}>{t.a11y.listenCode}</button>}</div>
        </div>
      </div>
      <p><button type="button" className="linkbtn" onClick={() => setShown(!shown)}>{shown ? t.done.hide : t.done.show}</button></p>

      <div className="panel" style={{ margin: '20px 0' }}>
        <h2 style={{ fontSize: 20, marginBottom: 8 }}>{t.done.download}</h2>
        <p className="hint" style={{ marginBottom: 12 }}>{t.done.downloadHint}</p>
        <form className="row2" onSubmit={(e) => { e.preventDefault(); download(); }}>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="memo-pwd">{t.done.memoPwd}</label>
            <input id="memo-pwd" type="password" value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="new-password" minLength={8} />
          </div>
          <div style={{ alignSelf: 'end' }}><button type="submit" className="btn ghost" disabled={pwd.length < 8}>{t.done.memoSave}</button></div>
        </form>
      </div>

      {files.length > 0 && (
        <div className={`notice ${failed.length ? 'warn' : 'info'}`} role="status">
          {t.done.files(ok, files.length)}
          {failed.length > 0 && (
            <>
              <ul>{failed.map((f) => <li key={f.id}>{f.file.name}: {f.error}</li>)}</ul>
              <button type="button" className="btn ghost small" style={{ marginTop: 10 }} disabled={retrying}
                onClick={async () => { setRetrying(true); await onRetry(failed); setRetrying(false); }}>{t.done.retryFiles}</button>
            </>
          )}
          {files.some((f) => f.state === 'uploading') && (
            <ul className="files">{files.filter((f) => f.state === 'uploading').map((f) => (
              <li key={f.id}><span>{f.file.name}</span><span className="meta">{Math.round(f.progress * 100)}%</span><span className="progress"><i style={{ width: `${f.progress * 100}%` }} /></span></li>
            ))}</ul>
          )}
        </div>
      )}

      <div className="panel">
        <label className="check"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /><span><b>{t.done.saved}</b></span></label>
        {!saved && <p className="hint" style={{ marginTop: 8 }}>{t.done.warnLeave}</p>}
        <div className="form-actions" style={{ borderTop: 0, paddingTop: 0 }}>
          <span />
          <button type="button" className="btn primary" disabled={!saved} onClick={() => nav('/status')}>{t.done.finish}</button>
        </div>
      </div>
    </div>
  );
}
