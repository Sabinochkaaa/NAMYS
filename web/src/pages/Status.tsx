import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { freshConfig } from '../config';
import { api, ApiError, uploadFile } from '../lib/api';
import { deriveReporter, normalizeCode, openText, ready, sealJson, sealText, toB64, type ReporterKeys } from '../lib/crypto';
import { ACCEPT, stripOnDevice } from '../lib/files';
import { isTelegram, tg } from '../lib/telegram';
import { STATUS_FLOW as FLOW } from '../constants';


interface Msg { id: string; author: 'reporter' | 'staff' | 'system'; kind: 'message' | 'status'; status: string | null; ct_reporter: string; created_at: string; files: number }
interface ReportView {
  code: string; status: string; category: string; region: string; anonymity: string; createdAt: string;
  transferred: { agency: string; date: string } | null; files: number; messages: Msg[]; telegram: boolean; canWrite: boolean;
}

export default function Status() {
  const { t } = useI18n();
  // Ключ и токен — только в памяти вкладки
  const [session, setSession] = useState<{ token: string; keys: ReporterKeys } | null>(null);
  const [code, setCode] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [deleted, setDeleted] = useState(false);

  async function open(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await ready();
      const c = normalizeCode(code);
      const keys = await deriveReporter(c, phrase);
      const { token } = await api('/api/session', { body: { code: c, authSecret: keys.authSecret } });
      setPhrase('');
      setSession({ token, keys });
    } catch (ex) {
      const c = (ex as ApiError).code;
      setErr(c === 'rate_limited' ? t.err_rate : c === 'not_found' || c === 'invalid' ? t.st_not_found : t.err_network);
    } finally {
      setBusy(false);
    }
  }

  if (deleted) return <div className="form-page"><div className="wrap form-wrap"><h1>{t.st_deleted}</h1></div></div>;

  if (!session) {
    return (
      <div className="form-page">
        <div className="wrap form-wrap">
          <h1>{t.st_title}</h1>
          <p className="intro">{t.st_text}</p>
          <form onSubmit={open}>
            <label className="field">
              <span className="lbl">{t.st_code}</span>
              <input type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="NMS-XXXX-XXXX-XXXX"
                autoComplete="off" autoCapitalize="characters" spellCheck={false} required />
            </label>
            <label className="field">
              <span className="lbl">{t.st_phrase}</span>
              <input type="password" value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" spellCheck={false} required />
            </label>
            {err && <p className="error" role="alert">{err}</p>}
            <button className="btn" disabled={busy}>{busy ? t.st_opening : t.st_open}</button>
          </form>
        </div>
      </div>
    );
  }

  return <ReportPage session={session} onLogout={() => { session.keys.privateKey.fill(0); setSession(null); }} onDeleted={() => { setSession(null); setDeleted(true); }} />;
}

function ReportPage({ session, onLogout, onDeleted }: { session: { token: string; keys: ReporterKeys }; onLogout: () => void; onDeleted: () => void }) {
  const { t, lang } = useI18n();
  const [r, setR] = useState<ReportView | null>(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [upgrade, setUpgrade] = useState<{ mode: 'confidential' | 'open'; name: string; contact: string } | null>(null);

  const load = () => api<ReportView>('/api/me/report', { token: session.token }).then(setR).catch((e) => {
    if ((e as ApiError).status === 401) onLogout();
  });
  useEffect(() => {
    load();
    const i = setInterval(load, 60_000);
    return () => clearInterval(i);
  }, []);

  if (!r) return <div className="form-page"><div className="wrap form-wrap">{t.loading}</div></div>;

  const decrypt = (m: Msg) => openText(m.ct_reporter, session.keys.publicKey, session.keys.privateKey) ?? '';
  const curIdx = FLOW.indexOf(r.status);
  const final = ['resolved', 'closed', 'rejected'].includes(r.status);
  const fmt = (s: string) => new Date(s).toLocaleString(lang === 'kk' ? 'kk-KZ' : lang === 'en' ? 'en-GB' : 'ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

  async function send() {
    if (!text.trim() && !files.length) return;
    setBusy(true);
    setErr('');
    try {
      const conf = await freshConfig();
      const msg = text.trim() || `[${t.st_attach}]`;
      const { uploadToken } = await api('/api/me/messages', {
        token: session.token,
        body: { ctOrg: sealText(msg, conf.keys.reports!), ctReporter: sealText(msg, toB64(session.keys.publicKey)) },
      });
      for (const f of files) {
        const clean = await stripOnDevice(f);
        await uploadFile('/api/me/files', clean.blob, clean.name, { 'x-upload-token': uploadToken }).catch((ex) => {
          setErr(`${f.name}: ${t.file_errors[(ex as ApiError).code] ?? t.err_network}`);
        });
      }
      setText('');
      setFiles([]);
      await load();
    } catch {
      setErr(t.err_network);
    } finally {
      setBusy(false);
    }
  }

  async function saveUpgrade() {
    if (!upgrade || upgrade.contact.trim().length < 5) { setErr(t.err_contact); return; }
    const conf = await freshConfig();
    if (!conf.keys.contacts) { setErr(t.err_not_configured); return; }
    await api('/api/me/contact', {
      token: session.token,
      body: { anonymity: upgrade.mode, contactCt: sealJson({ name: upgrade.name.trim(), contact: upgrade.contact.trim() }, conf.keys.contacts) },
    });
    setUpgrade(null);
    await load();
  }

  async function del() {
    if (!confirm(t.st_delete_confirm)) return;
    await api('/api/me/delete', { token: session.token, body: {} });
    onDeleted();
  }

  async function toggleTg(enable: boolean) {
    const w = tg();
    if (!w) return;
    await api('/api/me/telegram', { token: session.token, body: { initData: w.initData, enable } });
    await load();
  }

  const statusMsgs = r.messages.filter((m) => m.kind === 'status');
  const chat = r.messages.filter((m) => m.kind === 'message');

  return (
    <div className="form-page">
      <div className="wrap form-wrap">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', marginBottom: 20 }}>
          <span className="anon" style={{ margin: 0 }}>{t.anon_badge}</span>
          <button className="btn small ghost" onClick={onLogout}>{t.st_logout}</button>
        </div>
        <p className="muted small">{r.code}</p>
        <h1>{t.statuses[r.status][0]}</h1>
        <p className="intro">{t.statuses[r.status][1]}</p>
        <p className="small muted" style={{ marginTop: -16, marginBottom: 28 }}>
          {t.categories[r.category][0]}, {t.regions[r.region]}. {fmt(r.createdAt)}. {t.st_files(r.files)}.
          {r.transferred && <> {t.st_transferred(r.transferred.agency)}.</>}
        </p>

        <h2 style={{ fontSize: 20, marginBottom: 16 }}>{t.st_history}</h2>
        <ol className="timeline">
          {(final && curIdx === -1 ? [...FLOW.slice(0, 2), r.status] : FLOW).map((s, i) => {
            const idx = FLOW.indexOf(s);
            const cls = s === r.status ? 'current' : (idx !== -1 && (curIdx === -1 ? i < 2 : idx < curIdx)) ? 'done' : 'future';
            const comments = statusMsgs.filter((m) => m.status === s);
            return (
              <li key={s} className={cls} style={{ ['--i' as string]: i }}>
                <span />
                <div>
                  <b>{t.statuses[s][0]}</b>
                  {comments.map((m) => (
                    <div key={m.id} className="small" style={{ marginTop: 4 }}>
                      <span className="muted">{fmt(m.created_at)}.</span> {decrypt(m)}
                    </div>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>

        <h2 style={{ fontSize: 20, marginBottom: 16 }}>{t.st_chat}</h2>
        <div className="chat">
          {!chat.length && <p className="muted">{t.st_chat_empty}</p>}
          {chat.map((m) => (
            <div key={m.id} className={`msg ${m.author === 'reporter' ? 'me' : ''}`}>
              <div className="meta">{m.author === 'reporter' ? t.st_you : t.st_staff}, {fmt(m.created_at)}{m.files ? `. ${t.st_files(m.files)}` : ''}</div>
              {decrypt(m)}
            </div>
          ))}
        </div>

        {r.canWrite ? (
          <div className="panel">
            <label className="field" style={{ marginBottom: 12 }}>
              <span className="lbl">{t.st_write}</span>
              <textarea style={{ minHeight: 110 }} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <button className="btn" onClick={send} disabled={busy || (!text.trim() && !files.length)}>{t.st_send}</button>
              <label className="btn ghost small" style={{ cursor: 'pointer' }}>
                {t.st_attach}{files.length ? ` (${files.length})` : ''}
                <input type="file" multiple accept={ACCEPT} className="visually-hidden" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 5))} />
              </label>
              {busy && <span className="spinner" />}
            </div>
            {err && <p className="error">{err}</p>}
          </div>
        ) : <p className="notice">{t.st_closed}</p>}

        {isTelegram() && tg() && r.canWrite && (
          <label className="check" style={{ margin: '24px 0' }}>
            <input type="checkbox" checked={r.telegram} onChange={(e) => toggleTg(e.target.checked)} />
            <span>{t.st_tg}</span>
          </label>
        )}

        <div style={{ marginTop: 40, paddingTop: 24, borderTop: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'flex-start' }}>
          {r.anonymity !== 'open' && r.canWrite && !upgrade && (
            <button className="btn link" onClick={() => setUpgrade({ mode: r.anonymity === 'anonymous' ? 'confidential' : 'open', name: '', contact: '' })}>{t.st_upgrade}</button>
          )}
          {upgrade && (
            <div className="panel" style={{ width: '100%' }}>
              <div className="choices" style={{ marginBottom: 16 }}>
                {(['confidential', 'open'] as const).filter((m) => r.anonymity === 'anonymous' || m === 'open').map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={upgrade.mode === m} className="choice" onClick={() => setUpgrade({ ...upgrade, mode: m })}>
                    <span className="dot" /><span><b>{t.modes[m][0]}</b><small>{t.modes[m][1]}</small></span>
                  </button>
                ))}
              </div>
              <div className="row2">
                <label className="field"><span className="lbl">{t.contact_name}</span>
                  <input type="text" value={upgrade.name} onChange={(e) => setUpgrade({ ...upgrade, name: e.target.value })} /></label>
                <label className="field"><span className="lbl">{t.contact}</span>
                  <input type="text" value={upgrade.contact} onChange={(e) => setUpgrade({ ...upgrade, contact: e.target.value })} /></label>
              </div>
              <button className="btn small" onClick={saveUpgrade}>{t.st_upgrade_save}</button>
            </div>
          )}
          <button className="btn danger small" onClick={del}>{t.st_delete}</button>
        </div>
      </div>
    </div>
  );
}
