import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import { freshConfig, useConfig } from '../config';
import { api, ApiError, solvePow, uploadFile } from '../lib/api';
import { deriveReporter, generateCode, generatePhrase, ready, sealJson, toB64 } from '../lib/crypto';
import { ACCEPT, formatSize, stripOnDevice } from '../lib/files';
import { useDecode, useEncrypting } from '../lib/motion';
import { Stamp } from '../components/Seal';
import { CATEGORIES, REGIONS, SPHERES } from '../constants';


interface Draft {
  category: string; sphere: string; org: string; region: string; city: string; period: string;
  description: string; persons: string; links: string;
  anonymity: 'anonymous' | 'confidential' | 'open'; contactName: string; contact: string; agree: boolean;
}
const EMPTY: Draft = {
  category: '', sphere: 'other', org: '', region: '', city: '', period: '', description: '', persons: '', links: '',
  anonymity: 'anonymous', contactName: '', contact: '', agree: false,
};

interface Done { code: string; phrase: string; filesOk: number; filesTotal: number; fileErrors: string[] }

export default function Report() {
  const { t, lang } = useI18n();
  const cfg = useConfig();
  const nav = useNavigate();
  // Черновик живёт только в памяти компонента (ТЗ 4.2): без localStorage и cookies
  const [d, setD] = useState<Draft>(() => {
    // переход с карты: /report?region=astana — регион уже выбран
    const r = new URLSearchParams(location.search).get('region');
    return r && REGIONS.includes(r) ? { ...EMPTY, region: r } : EMPTY;
  });
  const [step, setStep] = useState(1);
  const [dir, setDir] = useState<'fwd' | 'back'>('fwd');
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));

  useEffect(() => { top.current?.scrollIntoView({ block: 'start' }); }, [step, done]);
  useEffect(() => {
    if (!busy && !done) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [busy, done]);

  const maxFiles = cfg?.maxFiles ?? 10;
  const maxMb = cfg?.maxFileMb ?? 20;

  function validate(s: number) {
    if (s === 1 && !d.category) return t.s1_hint;
    if (s === 2) {
      if (!d.region) return t.err_region;
      if (d.description.trim().length < 50) return t.err_desc;
    }
    if (s === 4) {
      if (d.anonymity !== 'anonymous' && d.contact.trim().length < 5) return t.err_contact;
      if (!d.agree) return t.err_agree;
    }
    return '';
  }
  function next() {
    const e = validate(step);
    setErr(e);
    if (!e) { setDir('fwd'); setStep(step + 1); }
  }

  async function submit() {
    const e = validate(4);
    setErr(e);
    if (e) return;
    try {
      const conf = await freshConfig();
      if (!conf.keys.reports || (d.anonymity !== 'anonymous' && !conf.keys.contacts)) { setErr(t.err_not_configured); return; }
      setBusy(t.sending_pow);
      const { challenge, difficulty } = await api('/api/pow');
      const nonce = await solvePow(challenge, difficulty);

      setBusy(t.sending_keys);
      await ready();
      const body = {
        org: d.org.trim(), city: d.city.trim(), description: d.description.trim(), persons: d.persons.trim(),
        links: d.links.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 20),
      };
      const contact = d.anonymity === 'anonymous' ? null : { name: d.contactName.trim(), contact: d.contact.trim() };

      let code = '', phrase = '', uploadToken = '';
      for (let attempt = 0; attempt < 3 && !uploadToken; attempt++) {
        code = generateCode();
        phrase = generatePhrase();
        const keys = await deriveReporter(code, phrase);
        setBusy(t.sending_send);
        try {
          const r = await api('/api/reports', {
            body: {
              code, authSecret: keys.authSecret, reporterPk: toB64(keys.publicKey),
              category: d.category, sphere: d.sphere, region: d.region, eventPeriod: d.period.trim() || null,
              anonymity: d.anonymity, lang,
              bodyCt: sealJson(body, conf.keys.reports),
              contactCt: contact ? sealJson(contact, conf.keys.contacts!) : null,
              pow: { challenge, nonce },
            },
          });
          uploadToken = r.uploadToken;
        } catch (ex) {
          if (!(ex instanceof ApiError && ex.code === 'code_taken')) throw ex;
        }
        keys.privateKey.fill(0);
      }

      const fileErrors: string[] = [];
      let ok = 0;
      for (let i = 0; i < files.length; i++) {
        setBusy(t.sending_files(i + 1, files.length));
        try {
          const clean = await stripOnDevice(files[i]);
          await uploadFile('/api/reports/files', clean.blob, clean.name, { 'x-upload-token': uploadToken });
          ok++;
        } catch (ex) {
          fileErrors.push(`${files[i].name}: ${t.file_errors[(ex as ApiError).code] ?? t.err_network}`);
        }
      }
      setFiles([]);
      setD(EMPTY);
      setDone({ code, phrase, filesOk: ok, filesTotal: files.length, fileErrors });
    } catch (ex) {
      const c = (ex as ApiError).code;
      setErr(c === 'rate_limited' ? t.err_rate : c === 'not_configured' ? t.err_not_configured : t.err_network);
    } finally {
      setBusy('');
    }
  }

  if (done) return <DoneScreen done={done} onFinish={() => nav('/status')} />;

  const stepTitles = [t.s1_title, t.s2_title, t.s3_title, t.s4_title];

  return (
    <div className="form-page" ref={top}>
      <div className="wrap form-wrap">
        <div className="anon">{t.anon_badge}</div>
        <div className="progress" aria-hidden="true">
          {[1, 2, 3, 4].map((i) => <span key={i} className={i <= step ? 'on' : ''} />)}
        </div>
        <p className="step-label">{t.step} {step} {t.of} 4: {t.steps[step - 1]}</p>
        <div key={step} className={`step-body ${dir}`}>
        <h1>{stepTitles[step - 1]}</h1>

        {step === 1 && (
          <>
            <p className="intro">{t.s1_hint}</p>
            <div className="choices" role="radiogroup" aria-label={t.s1_title}>
              {CATEGORIES.map((c) => (
                <button type="button" key={c} role="radio" aria-checked={d.category === c} className="choice"
                  onClick={() => { set('category', c); setErr(''); }}>
                  <span className="dot" />
                  <span><b>{t.categories[c][0]}</b><small>{t.categories[c][1]}</small></span>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 2 && (
          <div style={{ marginTop: 24 }}>
            <div className="row2">
              <label className="field">
                <span className="lbl">{t.sphere}</span>
                <span className="hint">&nbsp;</span>
                <select value={d.sphere} onChange={(e) => set('sphere', e.target.value)}>
                  {SPHERES.map((s) => <option key={s} value={s}>{t.spheres[s]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="lbl">{t.period}</span>
                <span className="hint">{t.period_hint}</span>
                <input type="text" maxLength={40} value={d.period} onChange={(e) => set('period', e.target.value)} />
              </label>
            </div>
            <label className="field">
              <span className="lbl">{t.org}</span>
              <span className="hint">{t.org_hint}</span>
              <input type="text" maxLength={300} value={d.org} onChange={(e) => set('org', e.target.value)} />
            </label>
            <div className="row2">
              <label className="field">
                <span className="lbl">{t.region}</span>
                <select value={d.region} onChange={(e) => set('region', e.target.value)} required>
                  <option value="">{t.region_pick}</option>
                  {REGIONS.map((r) => <option key={r} value={r}>{t.regions[r]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="lbl">{t.city}</span>
                <input type="text" maxLength={100} value={d.city} onChange={(e) => set('city', e.target.value)} />
              </label>
            </div>
            <label className="field">
              <span className="lbl">{t.desc}</span>
              <span className="hint">{t.desc_hint}</span>
              <textarea maxLength={5000} value={d.description} placeholder={t.desc_ph} onChange={(e) => set('description', e.target.value)} />
              <span className="hint" style={{ marginTop: 6 }}>{t.desc_count(d.description.length)}</span>
            </label>
            <label className="field">
              <span className="lbl">{t.persons}</span>
              <span className="hint">{t.persons_hint}</span>
              <input type="text" maxLength={500} value={d.persons} onChange={(e) => set('persons', e.target.value)} />
            </label>
          </div>
        )}

        {step === 3 && (
          <div style={{ marginTop: 16 }}>
            <p className="intro">{t.s3_hint.replace('{n}', String(maxFiles)).replace('{mb}', String(maxMb))}</p>
            <div className="notice">{t.s3_warning}</div>
            <div className="notice safe">{t.s3_meta}</div>
            <div className="drop">
              <label className="btn ghost" style={{ cursor: 'pointer' }}>
                {t.add_files}
                <input type="file" multiple accept={ACCEPT} className="visually-hidden"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? []);
                    setFiles((f) => [...f, ...picked].slice(0, maxFiles));
                    e.target.value = '';
                  }} />
              </label>
              {!files.length && <p className="small muted" style={{ marginTop: 12 }}>{t.no_files}</p>}
            </div>
            {files.length > 0 && (
              <ul className="filelist">
                {files.map((f, i) => (
                  <li key={i}>
                    <span>{f.name} <span className="muted">({formatSize(f.size)})</span>
                      {f.size > maxMb * 1024 * 1024 && <span className="bad"> — {t.file_errors.file_too_large}</span>}
                    </span>
                    <button className="btn link" onClick={() => setFiles(files.filter((_, j) => j !== i))}>{t.remove}</button>
                  </li>
                ))}
              </ul>
            )}
            <label className="field" style={{ marginTop: 28 }}>
              <span className="lbl">{t.links}</span>
              <span className="hint">{t.links_hint}</span>
              <textarea style={{ minHeight: 90 }} maxLength={3000} value={d.links} onChange={(e) => set('links', e.target.value)} />
            </label>
          </div>
        )}

        {step === 4 && (
          <div style={{ marginTop: 24 }}>
            <div className="choices" role="radiogroup" aria-label={t.s4_title}>
              {(['anonymous', 'confidential', 'open'] as const).map((m) => (
                <button type="button" key={m} role="radio" aria-checked={d.anonymity === m} className="choice" onClick={() => set('anonymity', m)}>
                  <span className="dot" />
                  <span>
                    <b>{t.modes[m][0]}{t.modes[m][2] && <span className="tag">{t.modes[m][2]}</span>}</b>
                    <small>{t.modes[m][1]}</small>
                  </span>
                </button>
              ))}
            </div>
            <p className="small muted" style={{ margin: '10px 0 24px' }}>{t.mode_note}</p>
            {d.anonymity !== 'anonymous' && (
              <div className="row2">
                <label className="field">
                  <span className="lbl">{t.contact_name}</span>
                  <input type="text" maxLength={150} value={d.contactName} onChange={(e) => set('contactName', e.target.value)} autoComplete="off" />
                </label>
                <label className="field">
                  <span className="lbl">{t.contact}</span>
                  <input type="text" maxLength={150} value={d.contact} onChange={(e) => set('contact', e.target.value)} autoComplete="off" />
                </label>
              </div>
            )}
            <label className="check">
              <input type="checkbox" checked={d.agree} onChange={(e) => set('agree', e.target.checked)} />
              <span>{t.agree} <Link to="/rules" target="_blank">{t.agree_rules}</Link></span>
            </label>
          </div>
        )}

        </div>

        {err && <p className="error shake" role="alert" key={err}>{err}</p>}
        {busy && <EncryptingPreview text={d.description} label={busy} />}

        <div className="form-nav">
          {step > 1 ? <button className="btn ghost" onClick={() => { setErr(''); setDir('back'); setStep(step - 1); }} disabled={!!busy}>{t.back}</button> : <span />}
          {step < 4
            ? <button className="btn" onClick={next}>{t.next}</button>
            : <button className="btn" onClick={submit} disabled={!!busy}>{t.submit}</button>}
        </div>
        <p className="draft-note">{t.draft_note}</p>
      </div>
    </div>
  );
}

function EncryptingPreview({ text, label }: { text: string; label: string }) {
  const { t } = useI18n();
  const out = useEncrypting(text.slice(0, 220), true);
  return (
    <div className="encrypting" role="status">
      <p className="sending"><span className="spinner" />{label}</p>
      <p className="enc-lbl">{t.encrypting}</p>
      <p className="enc-text" aria-hidden="true">{out}</p>
    </div>
  );
}

function DoneScreen({ done, onFinish }: { done: Done; onFinish: () => void }) {
  const { t } = useI18n();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const code = useDecode(done.code, { duration: 900, delay: 2000 });
  const phrase = useDecode(done.phrase, { duration: 1100, delay: 2500 });
  const text = `NAMYS\n${t.done_code}: ${done.code}\n${t.done_phrase}: ${done.phrase}\n`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'namys-key.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="form-page">
      <div className="wrap form-wrap">
        <h1>{t.done_title}</h1>
        <p className="intro">{t.done_text}</p>
        <div className="flip" aria-live="polite">
          <div className="flip-inner">
            <div className="flip-face envelope" aria-hidden="true">
              <span className="env-flap" />
              <span className="env-pocket" />
              <div className="env-stamp"><Stamp text={t.stamp} size={132} /></div>
            </div>
            <div className="flip-face back">
        <div className="key">
          <div className="k-label">{t.done_code}</div>
          <div className="k-code" aria-label={done.code}>{code}</div>
          <div className="k-label">{t.done_phrase}</div>
          <div className="k-phrase" aria-label={done.phrase}>{phrase}</div>
          <div className="k-actions">
            <button className="btn small" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))}>
              {copied ? t.copied : t.copy}
            </button>
            <button className="btn small ghost" onClick={download}>{t.download}</button>
          </div>
        </div>
            </div>
          </div>
        </div>
        {done.filesTotal > 0 && <p>{t.done_files(done.filesOk, done.filesTotal)}</p>}
        {done.fileErrors.map((e) => <p key={e} className="error">{e}</p>)}
        <p className="muted" style={{ margin: '16px 0 24px' }}>{t.done_next}</p>
        <label className="check" style={{ marginBottom: 24 }}>
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          <span>{t.done_saved}</span>
        </label>
        <button className="btn" disabled={!saved} onClick={onFinish}>{t.done_finish}</button>
      </div>
    </div>
  );
}
