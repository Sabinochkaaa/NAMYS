import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { freshConfig } from '../config';
import { api, ApiError, uploadFile } from '../lib/api';
import { deriveReporter, normalizeCode, openText, ready, sealJson, sealText, toB64, type ReporterKeys } from '../lib/crypto';
import { stripOnDevice } from '../lib/files';
import { onWipe } from '../lib/memory';
import { openMemo } from '../lib/memo';
import { isTelegram, telegramInitData } from '../lib/telegram';
import { ACCEPT, ALLOWED_EXT } from '../constants';

/*
 * Проверка статуса (ТЗ v2.0, п. 4.4–4.6). Ключи заявителя выводятся из кода и фразы на устройстве и живут
 * только в памяти компонента. Сессия — 30 минут; по истечении показываем понятное состояние «expired».
 */
interface Msg { id: string; staff_role?: string | null; author: 'reporter' | 'staff' | 'system'; kind: 'message' | 'status'; status: string | null; ct_reporter: string; created_at: string; read_at: string | null; files: number }
interface Me {
  code: string; status: string; anonymity: string; createdAt: string; history: { status: string; reason_code: string | null; created_at: string }[];
  transferred: { channel: string; sent_on: string } | null; files: number; messages: Msg[]; telegram: boolean;
  deletion: { state: string; refuse_code: string | null } | null; canWrite: boolean; awaitingReply: boolean;
}

export default function Status() {
  const { t, lang } = useI18n();
  const [code, setCode] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [session, setSession] = useState<{ token: string; keys: ReporterKeys } | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [memoFile, setMemoFile] = useState<File | null>(null);
  const [memoPwd, setMemoPwd] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  const logout = useCallback((reason = '') => {
    session?.keys.privateKey.fill(0);
    setSession(null); setMe(null); setPhrase(''); setErr(reason);
  }, [session]);
  useEffect(() => onWipe(() => { setSession(null); setMe(null); setCode(''); setPhrase(''); }), []);

  const load = useCallback(async (s = session) => {
    if (!s) return;
    try {
      setMe(await api<Me>('/api/v1/me/report', { token: s.token }));
    } catch (e) {
      if ((e as ApiError).status === 401) logout(t.errors.expired);
      else setErr(t.errors[(e as ApiError).code] ?? t.errors.generic);
    }
  }, [session, logout, t]);

  async function login(c = code, p = phrase) {
    setErr(''); setBusy(true);
    try {
      await ready();
      const norm = normalizeCode(c);
      const keys = await deriveReporter(norm, p);
      const r = await api<{ token: string }>('/api/v1/session', { body: { code: norm, authSecret: keys.authSecret } });
      const s = { token: r.token, keys };
      setSession(s);
      setPhrase('');
      await load(s);
      heading.current?.focus();
    } catch (e) {
      const ae = e as ApiError;
      setErr(ae.code === 'invalid_credentials' ? t.status.bad : t.errors[ae.code] ?? t.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  async function fromMemo() {
    if (!memoFile) return;
    const v = await openMemo(memoFile, memoPwd);
    setMemoPwd('');
    if (!v) { setErr(t.status.memoBad); return; }
    setCode(v.code); setMemoFile(null);
    await login(v.code, v.phrase);
  }

  // сессия на сервере живёт 30 минут: предупреждаем и выходим по истечении
  useEffect(() => {
    if (!session) return;
    const id = setTimeout(() => logout(t.errors.expired), 30 * 60_000);
    return () => clearTimeout(id);
  }, [session, logout, t]);

  if (!session || !me) {
    return (
      <div className="wrap page page-narrow">
        <h1 style={{ fontSize: 'clamp(30px,4vw,44px)' }}>{t.status.title}</h1>
        <p className="muted" style={{ fontSize: 18, margin: '12px 0 24px' }}>{t.status.lead}</p>
        {err && <div className="notice error" role="alert">{err}</div>}
        <form className="panel" onSubmit={(e) => { e.preventDefault(); login(); }}>
          <div className="field">
            <label htmlFor="code">{t.status.code}</label>
            <input id="code" type="text" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="NMS-XXXX-XXXX-XXXX" required />
          </div>
          <div className="field">
            <label htmlFor="phrase">{t.status.phrase}</label>
            <input id="phrase" type="password" value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" spellCheck={false} aria-describedby="phrase-h" required />
            <p className="hint" id="phrase-h">{t.status.phraseHint}</p>
          </div>
          <button type="submit" className="btn primary" disabled={busy || !code || !phrase}>{busy ? <><span className="spinner" aria-hidden="true" /> {t.status.checking}</> : t.status.login}</button>
          {busy && <p className="sr-only" role="status">{t.status.checking}</p>}
        </form>
        <details className="panel" style={{ marginTop: 16 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{t.status.memo}</summary>
          <form style={{ marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); fromMemo(); }}>
            <div className="field"><input type="file" accept=".namys,application/octet-stream" aria-label={t.status.memo} onChange={(e) => setMemoFile(e.target.files?.[0] ?? null)} /></div>
            <div className="field">
              <label htmlFor="memo-pwd">{t.status.memoPwd}</label>
              <input id="memo-pwd" type="password" value={memoPwd} onChange={(e) => setMemoPwd(e.target.value)} autoComplete="off" />
            </div>
            <button type="submit" className="btn ghost" disabled={!memoFile || !memoPwd || busy}>{t.status.memoOpen}</button>
          </form>
        </details>
      </div>
    );
  }

  const st = t.statuses[me.status] ?? [me.status, ''];
  const fmt = (d: string) => new Date(d).toLocaleString(lang === 'kk' ? 'kk-KZ' : 'ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="wrap page">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <h1 ref={heading} tabIndex={-1} style={{ fontSize: 'clamp(28px,3.6vw,40px)' }}>{me.code}</h1>
        <button type="button" className="btn ghost small" onClick={() => logout()}>{t.status.logout}</button>
      </div>
      <p className="muted small">{t.status.expiresNote}</p>
      {err && <div className="notice error" role="alert">{err}</div>}

      <div className="status-grid" style={{ marginTop: 20 }}>
        <div>
          <section className="panel" aria-labelledby="cur-h">
            <h2 id="cur-h" style={{ fontSize: 15, color: 'var(--muted)', fontWeight: 600, marginBottom: 10 }}>{t.status.current}</h2>
            <span className="status-badge">{st[0]}</span>
            <p style={{ marginTop: 12 }}>{st[1]}</p>
            {me.awaitingReply && <div className="notice warn" role="status">{t.status.needReply}</div>}
            {me.transferred && <p className="muted">{t.status.transferred(new Date(me.transferred.sent_on).toLocaleDateString(lang === 'kk' ? 'kk-KZ' : 'ru-RU'))}</p>}
          </section>

          <Chat me={me} session={session} reload={() => load()} onError={(e) => (e.status === 401 ? logout(t.errors.expired) : setErr(t.errors[e.code] ?? t.errors.generic))} fmt={fmt} />
        </div>

        <div style={{ display: 'grid', gap: 20 }}>
          <section className="panel" aria-labelledby="hist-h">
            <h2 id="hist-h" style={{ fontSize: 20, marginBottom: 14 }}>{t.status.history}</h2>
            <ol className="timeline">
              {me.history.map((h, i) => (
                <li key={i}>
                  <span><b>{t.statuses[h.status]?.[0] ?? h.status}</b><time dateTime={h.created_at}>{fmt(h.created_at)}</time>
                    {h.reason_code && t.reasons[h.reason_code] && <><br /><span className="muted small">{t.reasons[h.reason_code]}</span></>}</span>
                </li>
              ))}
            </ol>
          </section>
          <ModeUpgrade me={me} token={session.token} onDone={() => load()} />
          <TelegramBlock me={me} token={session.token} onDone={() => load()} />
          <DeletionBlock me={me} token={session.token} onDone={() => load()} />
        </div>
      </div>
    </div>
  );
}

function Chat({ me, session, reload, onError, fmt }: { me: Me; session: { token: string; keys: ReporterKeys }; reload: () => void; onError: (e: ApiError) => void; fmt: (d: string) => string }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [fileErr, setFileErr] = useState('');
  const open = (ct: string) => openText(ct, session.keys.publicKey, session.keys.privateKey) ?? '…';

  async function send() {
    if (!text.trim() && !file) return;
    setSending(true); setFileErr('');
    try {
      const conf = await freshConfig();
      const body = text.trim() || '📎';
      const r = await api('/api/v1/me/messages', { token: session.token, body: { ctOrg: sealText(body, conf.keys.reports!), ctReporter: sealText(body, toB64(session.keys.publicKey)) } });
      if (file) {
        if (!ALLOWED_EXT.test(file.name)) throw new ApiError(415, 'type_not_allowed');
        const clean = await stripOnDevice(file);
        try { await uploadFile('/api/v1/me/files', clean.blob, clean.name, { 'x-upload-token': r.uploadToken }); }
        catch (e) { setFileErr(`${file.name}: ${t.form.fileErrors[(e as ApiError).code] ?? t.form.fileErrors.network}`); }
      }
      setText(''); setFile(null);
      reload();
    } catch (e) {
      onError(e as ApiError);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel" style={{ marginTop: 20 }} aria-labelledby="chat-h">
      <h2 id="chat-h" style={{ fontSize: 20, marginBottom: 14 }}>{t.status.chat}</h2>
      {me.messages.length === 0 ? <p className="muted">{t.status.chatEmpty}</p> : (
        <ol className="chat" aria-live="polite">
          {me.messages.map((m) => (
            <li key={m.id} className={`msg ${m.author === 'reporter' ? 'me' : ''} ${m.kind === 'status' ? 'status' : ''}`}>
              <header>
                <span>{m.author === 'reporter' ? t.status.you : m.author === 'staff' ? t.status.team(t.roles[m.staff_role ?? ''] ?? '') : t.status.system}</span>
                <time dateTime={m.created_at}>{fmt(m.created_at)}</time>
                {m.kind === 'status' && m.status && <span>· {t.statuses[m.status]?.[0]}</span>}
                {m.author === 'reporter' && <span>· {m.read_at ? t.status.read : t.status.delivered}</span>}
                {m.files > 0 && <span>· 📎 {m.files}</span>}
              </header>
              <p>{open(m.ct_reporter)}</p>
            </li>
          ))}
        </ol>
      )}
      {me.canWrite ? (
        <form onSubmit={(e) => { e.preventDefault(); send(); }}>
          <div className="field">
            <label htmlFor="msg">{t.status.write}</label>
            <textarea spellCheck={false} autoCorrect="off" id="msg" value={text} maxLength={5000} onChange={(e) => setText(e.target.value)} style={{ minHeight: 110 }} />
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
            <label className="btn ghost small" style={{ cursor: 'pointer' }}>
              {file ? file.name : t.status.attach}
              <input type="file" className="sr-only" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
            <button type="submit" className="btn primary" disabled={sending || (!text.trim() && !file)}>{sending ? <span className="spinner" aria-hidden="true" /> : null} {t.status.send}</button>
          </div>
          {fileErr && <p className="field-error" role="alert">{fileErr}</p>}
        </form>
      ) : <p className="muted">{t.status.closed}</p>}
    </section>
  );
}

function ModeUpgrade({ me, token, onDone }: { me: Me; token: string; onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'confidential' | 'open'>(me.anonymity === 'confidential' ? 'open' : 'confidential');
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState('');
  if (me.anonymity === 'open') return null;
  async function save() {
    if (contact.trim().length < 5) { setErr(t.form.err.contact); return; }
    if (mode === 'open' && name.trim().length < 2) { setErr(t.form.err.name); return; }
    if (!consent) { setErr(t.form.err.consent); return; }
    try {
      const conf = await freshConfig();
      await api('/api/v1/me/contact', { token, body: { anonymity: mode, contactCt: sealJson({ name: name.trim(), contact: contact.trim() }, conf.keys.contacts!), consentVersion: conf.consentVersion } });
      setOpen(false); onDone();
    } catch (e) { setErr(t.errors[(e as ApiError).code] ?? t.errors.generic); }
  }
  return (
    <section className="panel" aria-labelledby="mode-h">
      <h2 id="mode-h" style={{ fontSize: 20, marginBottom: 8 }}>{t.status.modeTitle}</h2>
      <p>{t.anonymity[me.anonymity]}</p>
      {!open ? <button type="button" className="linkbtn" onClick={() => setOpen(true)}>{t.status.modeUp}</button> : (
        <form onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div className="choices" style={{ marginBottom: 12 }}>
            {(['confidential', 'open'] as const).filter((m) => !(me.anonymity === 'confidential' && m === 'confidential')).map((m) => (
              <label className="choice" key={m}><input type="radio" name="up" checked={mode === m} onChange={() => { setMode(m); setConsent(false); }} /><span><b>{t.form.s4.modes[m][0]}</b><span>{t.form.s4.modes[m][1]}</span></span></label>
            ))}
          </div>
          <ul className="small muted">{(mode === 'open' ? t.form.s4.openPoints : t.form.s4.confPoints).map((p) => <li key={p}>{p}</li>)}</ul>
          <div className="field"><label htmlFor="up-name">{t.form.s4.contactName}</label><input id="up-name" type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></div>
          <div className="field"><label htmlFor="up-contact">{t.form.s4.contact}</label><input id="up-contact" type="text" value={contact} onChange={(e) => setContact(e.target.value)} autoComplete="off" /></div>
          <label className="check" style={{ marginBottom: 12 }}><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span>{mode === 'open' ? t.form.s4.consent : t.form.s4.consentConf}</span></label>
          <p className="hint">{t.form.s4.modeNote}</p>
          {err && <p className="field-error" role="alert">{err}</p>}
          <div style={{ display: 'flex', gap: 10, marginTop: 12 }}><button type="submit" className="btn primary small">{t.next}</button><button type="button" className="btn ghost small" onClick={() => setOpen(false)}>{t.close}</button></div>
        </form>
      )}
    </section>
  );
}

function TelegramBlock({ me, token, onDone }: { me: Me; token: string; onDone: () => void }) {
  const { t } = useI18n();
  const [err, setErr] = useState('');
  async function toggle(enable: boolean) {
    try { await api('/api/v1/me/telegram', { token, body: { enable, initData: enable ? telegramInitData() : undefined } }); onDone(); }
    catch (e) { setErr(t.errors[(e as ApiError).code] ?? t.errors.generic); }
  }
  return (
    <section className="panel" aria-labelledby="tg-h">
      <h2 id="tg-h" style={{ fontSize: 20, marginBottom: 8 }}>{t.status.tgTitle}</h2>
      <p className="small">{t.status.tgText}</p>
      {me.telegram ? <button type="button" className="btn ghost small" onClick={() => toggle(false)}>{t.status.tgOff}</button>
        : isTelegram() ? <button type="button" className="btn ghost small" onClick={() => toggle(true)}>{t.status.tgOn}</button>
        : <p className="hint">{t.status.tgOnlyIn}</p>}
      {err && <p className="field-error" role="alert">{err}</p>}
    </section>
  );
}

function DeletionBlock({ me, token, onDone }: { me: Me; token: string; onDone: () => void }) {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState('');
  const state = me.deletion?.state;
  return (
    <section className="panel" aria-labelledby="del-h">
      <h2 id="del-h" style={{ fontSize: 20, marginBottom: 8 }}>{t.status.delTitle}</h2>
      <p className="small">{t.status.delText}</p>
      {state === 'pending' ? <p className="notice info">{t.status.delPending}</p>
        : state === 'refused' && !confirm ? <p className="notice warn">{t.status.delRefused}</p>
        : !confirm ? <button type="button" className="btn ghost small" onClick={() => setConfirm(true)}>{t.status.delAsk}</button>
        : (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span>{t.status.delConfirm}</span>
            <button type="button" className="btn danger small" onClick={async () => {
              try { await api('/api/v1/me/deletion-request', { token, body: {} }); setConfirm(false); onDone(); }
              catch (e) { setErr(t.errors[(e as ApiError).code] ?? t.errors.generic); }
            }}>{t.status.delAsk}</button>
            <button type="button" className="btn ghost small" onClick={() => setConfirm(false)}>{t.close}</button>
          </div>
        )}
      {err && <p className="field-error" role="alert">{err}</p>}
    </section>
  );
}
