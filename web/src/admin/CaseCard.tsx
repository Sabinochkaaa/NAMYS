import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errMsg, fmt, LABELS } from './shared';
import { toast, Skeleton } from './toast';
import { keystore } from './keystore';
import { decryptFile, openJson, openText, sealText } from '../lib/crypto';
import type { Me } from './AdminAuth';
import { ru } from '../i18n/ru';

interface Card {
  report: { id: string; code: string; category: string; sphere: string; region: string; event_period: string | null; anonymity: string; lang: string; body_ct: string; status: string; priority: string; tags: string[]; created_at: string; sla_due_at: string | null; first_response_at: string | null; reporter_pk?: string };
  messages: { id: string; author: string; kind: string; status: string | null; ct_org: string; created_at: string; read_at: string | null; staff_name: string | null; staff_role: string | null }[];
  notes: { id: string; ct_org: string; created_at: string; staff_name: string }[];
  files: { id: string; message_id: string | null; kind: string; mime: string; size_bytes: number; name_ct: string; scan_status: string; sha256_original: string | null; sha256_clean: string | null; processing: { steps?: string[]; tools?: Record<string, string>; verified?: boolean }; created_at: string }[];
  events: { from_status: string | null; to_status: string; reason_code: string | null; actor_role: string | null; created_at: string; staff_name: string | null }[];
  transfers: { id: string; recipient: string; channel: string; package_sha256: string; manifest: { files: unknown[] }; state: string; prepared_by: string; prepared_name: string; approved_name: string | null; approval_state: string | null; sent_on: string | null; outgoing_ref: string | null; recorded_name: string | null; created_at: string }[];
  holds: { id: string; reason_code: string; created_at: string; released_at: string | null; set_by_name: string }[];
  approvals: { id: string; kind: string; state: string; reason_code: string; valid_until: string | null; requested_by: string; requested_name: string; decided_name: string | null; created_at: string }[];
  access: { action: string; staff_name: string; created_at: string }[];
  deletion: { id: string; state: string; source: string; created_at: string }[];
  hasContact: boolean;
  transitions: { to: string; reason?: 'reject_reason' | 'close_reason'; externalMessage: boolean }[];
}
interface Ref { kind: string; key: string; label_ru: string; label_kk: string; active: boolean }
interface Tpl { id: string; title: string; body_ru: string; body_kk: string }
const TABS = ['Описание', 'Доказательства', 'Переписка', 'История', 'Заметки', 'Передача', 'Журнал доступа'] as const;

export default function CaseCard({ me }: { me: Me }) {
  const { id } = useParams();
  const [c, setC] = useState<Card | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<(typeof TABS)[number]>('Описание');
  const [refs, setRefs] = useState<Ref[]>([]);
  const [tpls, setTpls] = useState<Tpl[]>([]);
  const load = () => api<Card>(`/cases/${id}`).then(setC).catch((e) => setErr(errMsg(e)));
  useEffect(() => { load(); api('/reference').then((r) => setRefs(r.items)); api('/templates').then((r) => setTpls(r.templates)); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const k = keystore.reports;
  const body = useMemo(() => (c && k ? openJson<{ org?: string; city?: string; description?: string; persons?: string; links?: string[] }>(c.report.body_ct, k.publicKey, k.privateKey) : null), [c, k]);
  if (err) return <p className="error" role="alert">{err} <Link to="/">К очереди</Link></p>;
  if (!c || !k) return <Skeleton />;
  const r = c.report;
  const open = (ct: string) => openText(ct, k.publicKey, k.privateKey) ?? '[не удалось расшифровать]';
  const refLabel = (kind: string, key: string | null) => refs.find((x) => x.kind === kind && x.key === key)?.label_ru ?? key ?? '';

  return (
    <>
      <p className="crumbs"><Link to="/">Очередь</Link> / {r.code}</p>
      <header className="case-head">
        <div>
          <h1>{r.code}</h1>
          <p className="muted">{LABELS.categories[r.category]} · {refLabel('sphere', r.sphere)} · {ru.regions[r.region]} · {LABELS.anonymity[r.anonymity]} · язык заявителя: {r.lang.toUpperCase()}</p>
        </div>
        <div className="case-meta">
          <span className={`st st-${r.status}`}>{LABELS.statuses[r.status]}</span>
          <span className="muted small">SLA первой реакции: {r.first_response_at ? `выполнен ${fmt(r.first_response_at)}` : `до ${fmt(r.sla_due_at)}`}</span>
        </div>
      </header>

      <div className="case-grid">
        <div>
          <div className="tabs" role="tablist" aria-label="Разделы дела">
            {TABS.map((tb) => (
              <button key={tb} type="button" role="tab" id={`tab-${tb}`} aria-selected={tab === tb} aria-controls="tabpanel" onClick={() => setTab(tb)}>
                {tb}{tb === 'Доказательства' ? ` (${c.files.length})` : tb === 'Переписка' ? ` (${c.messages.length})` : ''}
              </button>
            ))}
          </div>
          <section className="tabpanel" role="tabpanel" id="tabpanel" aria-labelledby={`tab-${tab}`}>
            {tab === 'Описание' && (
              body ? (
                <dl className="kv">
                  <dt>Организация</dt><dd>{body.org || '—'}</dd>
                  <dt>Город</dt><dd>{body.city || '—'}</dd>
                  <dt>Период</dt><dd>{r.event_period || '—'}</dd>
                  <dt>Описание</dt><dd className="pre">{body.description}</dd>
                  <dt>Причастные лица</dt><dd className="pre">{body.persons || '—'}</dd>
                  <dt>Ссылки</dt><dd>{body.links?.length ? body.links.map((l) => <div key={l}><code>{l}</code> <span className="muted small">(не открывайте с рабочего устройства без проверки; переход без реферера)</span></div>) : '—'}</dd>
                </dl>
              ) : <p className="error">Не удалось расшифровать — проверьте ключ.</p>
            )}
            {tab === 'Доказательства' && <Evidence c={c} />}
            {tab === 'Переписка' && <Messages c={c} open={open} tpls={tpls} onSent={load} />}
            {tab === 'История' && (
              <ol className="timeline">
                {c.events.map((e, i) => <li key={i}><span><b>{LABELS.statuses[e.to_status]}</b> <time>{fmt(e.created_at)}</time><br /><span className="muted small">{e.staff_name ?? 'система'}{e.actor_role ? ` · ${LABELS.roles[e.actor_role] ?? e.actor_role}` : ''}{e.reason_code ? ` · причина: ${refLabel(e.to_status === 'rejected' ? 'reject_reason' : e.to_status === 'transferred' ? 'channel' : 'close_reason', e.reason_code)}` : ''}</span></span></li>)}
              </ol>
            )}
            {tab === 'Заметки' && <Notes c={c} open={open} onSaved={load} />}
            {tab === 'Передача' && <Transfer me={me} c={c} body={body} refs={refs} tpls={tpls} onChange={load} />}
            {tab === 'Журнал доступа' && (
              <table className="tbl"><thead><tr><th>Когда</th><th>Кто</th><th>Действие</th></tr></thead>
                <tbody>{c.access.map((a, i) => <tr key={i}><td className="small">{fmt(a.created_at)}</td><td>{a.staff_name}</td><td>{LABELS.actions[a.action] ?? a.action}</td></tr>)}</tbody></table>
            )}
          </section>
        </div>

        <aside className="case-side">
          <StatusPanel c={c} refs={refs} tpls={tpls} onDone={load} />
          <MetaPanel c={c} onDone={load} />
          {me.staff?.role === 'lawyer' && c.hasContact && <Vault c={c} me={me} onDone={load} />}
          {me.staff?.role === 'lawyer' && <Holds c={c} onDone={load} />}
          {c.deletion.some((d) => d.state === 'pending') && <div className="side-box warn"><b>Есть запрос на удаление</b><p className="small">Решение — в разделе «Удаление и хранение».</p></div>}
        </aside>
      </div>
    </>
  );

  // ---------- внутренние компоненты ----------
  function sealBoth(text: string) {
    const pk = (c!.report as { reporter_pk?: string }).reporter_pk;
    return pk ? { ctOrg: sealText(text, k!.publicKeyB64), ctReporter: sealText(text, pk) } : null;
  }
  function StatusPanel({ c, refs, tpls, onDone }: { c: Card; refs: Ref[]; tpls: Tpl[]; onDone: () => void }) {
    const [to, setTo] = useState('');
    const [reason, setReason] = useState('');
    const [msg, setMsg] = useState('');
    const [busy, setBusy] = useState(false);
    const t = c.transitions.find((x) => x.to === to);
    if (!c.transitions.length) return <div className="side-box"><b>Статус</b><p className="small muted">Для вашей роли переходов нет. «Передано» ставится в разделе «Передача».</p></div>;
    return (
      <form className="side-box" onSubmit={async (e) => {
        e.preventDefault();
        if (!t) return;
        if (t.reason && !reason) return toast('Выберите причину', true);
        if (t.externalMessage && !msg.trim()) return toast('Напишите сообщение заявителю', true);
        setBusy(true);
        try {
          const m = msg.trim() ? sealBoth(msg.trim()) : null;
          if (msg.trim() && !m) throw new Error('no_pk');
          await api(`/cases/${c.report.id}/status`, { body: { to, reasonCode: reason || undefined, ...(m ?? {}) } });
          toast('Статус изменён'); setTo(''); setReason(''); setMsg(''); onDone();
        } catch (ex) { toast(errMsg(ex), true); } finally { setBusy(false); }
      }}>
        <b>Сменить статус</b>
        <label className="field"><span className="lbl">Новый статус</span>
          <select value={to} onChange={(e) => { setTo(e.target.value); setReason(''); }} required>
            <option value="">Выберите…</option>
            {c.transitions.map((x) => <option key={x.to} value={x.to}>{LABELS.statuses[x.to]}</option>)}
          </select></label>
        {t?.reason && (
          <label className="field"><span className="lbl">Причина</span>
            <select value={reason} onChange={(e) => setReason(e.target.value)} required>
              <option value="">Выберите…</option>
              {refs.filter((x) => x.kind === t.reason && x.active).map((x) => <option key={x.key} value={x.key}>{x.label_ru}</option>)}
            </select></label>
        )}
        {to && (
          <label className="field"><span className="lbl">Сообщение заявителю{t?.externalMessage ? ' (обязательно)' : ' (необязательно)'}</span>
            <TemplatePicker tpls={tpls} lang={c.report.lang} onPick={setMsg} />
            <textarea value={msg} onChange={(e) => setMsg(e.target.value)} rows={4} /></label>
        )}
        <button className="btn small" disabled={busy || !to}>Применить</button>
      </form>
    );
  }
}

function TemplatePicker({ tpls, lang, onPick }: { tpls: Tpl[]; lang: string; onPick: (s: string) => void }) {
  if (!tpls.length) return null;
  return (
    <select aria-label="Вставить шаблон" defaultValue="" onChange={(e) => { const tp = tpls.find((x) => x.id === e.target.value); if (tp) onPick(lang === 'kk' ? tp.body_kk : tp.body_ru); e.target.value = ''; }}>
      <option value="">Шаблон ({lang === 'kk' ? 'KZ' : 'RU'})…</option>
      {tpls.map((tp) => <option key={tp.id} value={tp.id}>{tp.title}</option>)}
    </select>
  );
}

function MetaPanel({ c, onDone }: { c: Card; onDone: () => void }) {
  const r = c.report;
  const save = async (patch: { tags?: string[]; priority?: string }) => {
    try { await api(`/cases/${r.id}/meta`, { body: patch }); onDone(); } catch (e) { toast(errMsg(e), true); }
  };
  return (
    <div className="side-box">
      <b>Приоритет и метки</b>
      <select aria-label="Приоритет" value={r.priority} onChange={(e) => save({ priority: e.target.value })}>
        {Object.entries(LABELS.priorities).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <div className="chips">
        {Object.entries(LABELS.tags).map(([k, v]) => (
          <button key={k} type="button" className={`chip ${r.tags.includes(k) ? 'on' : ''}`} aria-pressed={r.tags.includes(k)}
            onClick={() => save({ tags: r.tags.includes(k) ? r.tags.filter((x) => x !== k) : [...r.tags, k] })}>{v}</button>
        ))}
      </div>
    </div>
  );
}

function Evidence({ c }: { c: Card }) {
  const [preview, setPreview] = useState<{ id: string; html: string } | null>(null);
  const [busy, setBusy] = useState('');
  const k = keystore.reports!;
  async function fetchFile(f: Card['files'][number]) {
    const res = await fetch(`/api/v1/staff/files/${f.id}`, { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error('not_found');
    return new Uint8Array(await decryptFile(await res.arrayBuffer(), res.headers.get('x-key-sealed')!, res.headers.get('x-iv')!, k));
  }
  async function show(f: Card['files'][number]) {
    setBusy(f.id);
    try {
      const data = await fetchFile(f);
      let bin = '';
      for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
      const url = `data:${f.mime};base64,${btoa(bin)}`;
      // изолированный просмотр: iframe с sandbox без скриптов и без same-origin — у содержимого нет доступа к админке
      const tag = f.kind === 'image' ? `<img src="${url}" style="max-width:100%;max-height:96vh">` : f.kind === 'video' ? `<video controls src="${url}" style="max-width:100%;max-height:96vh"></video>` : `<audio controls src="${url}"></audio>`;
      setPreview({ id: f.id, html: `<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;background:#111">${tag}</body>` });
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(''); }
  }
  async function download(f: Card['files'][number]) {
    if (!confirm('Скачать файл на это устройство? Открывайте документы только в изолированной среде. Действие записывается в журнал.')) return;
    setBusy(f.id);
    try {
      const data = await fetchFile(f);
      const url = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/octet-stream' }));
      const a = document.createElement('a');
      a.href = url; a.download = `${c.report.code}-${f.id.slice(0, 8)}.${f.mime.split('/')[1]?.replace('vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx') ?? 'bin'}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(''); }
  }
  if (!c.files.length) return <p className="muted">Файлов нет.</p>;
  return (
    <>
      <p className="notice warn small">Показаны очищенные производные копии: метаданные удалены, изображения перекодированы. Это не неизменённые оригиналы — исходные файлы NAMYS не хранит (ADR-0004).</p>
      <ul className="evidence">
        {c.files.map((f) => (
          <li key={f.id}>
            <div><b>{openText(f.name_ct, k.publicKey, k.privateKey) ?? 'файл'}</b> <span className="muted small">· {f.kind} · {f.mime} · {(f.size_bytes / 1024).toFixed(0)} КБ{f.message_id ? ' · из переписки' : ''}</span></div>
            <div className="small">Антивирус: {f.scan_status === 'clean' ? <span className="ok">проверен</span> : <span className="error">не проверен (ClamAV не подключён — тестовый режим)</span>} · Метаданные: {f.processing.verified ? 'удалены и перепроверены' : 'не подтверждено'}</div>
            <div className="hash small">SHA-256 исходного: <code>{f.sha256_original ?? '—'}</code></div>
            <div className="hash small">SHA-256 копии: <code>{f.sha256_clean ?? '—'}</code></div>
            <div className="muted small">Обработка: {(f.processing.steps ?? []).join(' → ')} · {Object.entries(f.processing.tools ?? {}).map(([a, b]) => `${a} ${b}`).join(', ')}</div>
            <div className="row-actions">
              {['image', 'video', 'audio'].includes(f.kind) && <button type="button" className="btn ghost small" disabled={busy === f.id} onClick={() => show(f)}>Просмотр в песочнице</button>}
              <button type="button" className="btn ghost small" disabled={busy === f.id} onClick={() => download(f)}>Скачать</button>
            </div>
            {preview?.id === f.id && (
              <div className="sandbox">
                <iframe title="Изолированный просмотр файла" sandbox="" srcDoc={preview.html} />
                <button type="button" className="btn ghost small" onClick={() => setPreview(null)}>Закрыть просмотр</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function Messages({ c, open, tpls, onSent }: { c: Card; open: (ct: string) => string; tpls: Tpl[]; onSent: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const k = keystore.reports!;
  const pk = (c.report as { reporter_pk?: string }).reporter_pk;
  return (
    <>
      <ol className="chat-adm">
        {c.messages.map((m) => (
          <li key={m.id} className={`m ${m.author}`}>
            <header>{m.author === 'reporter' ? 'Заявитель' : `${m.staff_name ?? 'Сотрудник'} · ${LABELS.roles[m.staff_role ?? ''] ?? ''}`} · {fmt(m.created_at)}
              {m.kind === 'status' && m.status ? ` · статус: ${LABELS.statuses[m.status]}` : ''}
              {m.author !== 'reporter' && <> · {m.read_at ? 'прочитано заявителем' : 'доставлено'}</>}</header>
            <p className="pre">{open(m.ct_org)}</p>
          </li>
        ))}
      </ol>
      {!['closed', 'rejected'].includes(c.report.status) && pk ? (
        <form onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim()) return;
          setBusy(true);
          try {
            await api(`/cases/${c.report.id}/messages`, { body: { ctOrg: sealText(text.trim(), k.publicKeyB64), ctReporter: sealText(text.trim(), pk) } });
            setText(''); toast('Сообщение отправлено'); onSent();
          } catch (ex) { toast(errMsg(ex), true); } finally { setBusy(false); }
        }}>
          <label className="field"><span className="lbl">Ответ заявителю</span>
            <TemplatePicker tpls={tpls} lang={c.report.lang} onPick={setText} />
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} />
            <span className="hint">Проверьте текст перед отправкой: заявителю не должны уйти сведения о других делах или сотрудниках.</span></label>
          <button className="btn small" disabled={busy || !text.trim()}>Отправить</button>
        </form>
      ) : <p className="muted">Дело закрыто — переписка недоступна.</p>}
    </>
  );
}

function Notes({ c, open, onSaved }: { c: Card; open: (ct: string) => string; onSaved: () => void }) {
  const [text, setText] = useState('');
  const k = keystore.reports!;
  return (
    <>
      <p className="muted small">Внутренние заметки не видны заявителю и не входят в пакет передачи.</p>
      <ul className="notes">{c.notes.map((n) => <li key={n.id}><header className="small muted">{n.staff_name} · {fmt(n.created_at)}</header><p className="pre">{open(n.ct_org)}</p></li>)}</ul>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        try { await api(`/cases/${c.report.id}/notes`, { body: { ctOrg: sealText(text.trim(), k.publicKeyB64) } }); setText(''); onSaved(); toast('Заметка сохранена'); }
        catch (ex) { toast(errMsg(ex), true); }
      }}>
        <label className="field"><span className="lbl">Новая заметка</span><textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} /></label>
        <button className="btn small" disabled={!text.trim()}>Сохранить</button>
      </form>
    </>
  );
}

function Transfer({ me, c, body, refs, tpls, onChange }: { me: Me; c: Card; body: { org?: string; city?: string; description?: string; persons?: string; links?: string[] } | null; refs: Ref[]; tpls: Tpl[]; onChange: () => void }) {
  const [f, setF] = useState({ recipient: '', channel: 'official_letter', notes: false, contacts: false, pii: false });
  const [busy, setBusy] = useState('');
  const [sent, setSent] = useState({ sentOn: new Date().toISOString().slice(0, 10), outgoingRef: '', msg: '' });
  const isLawyer = me.staff?.role === 'lawyer';
  const active = c.transfers.find((x) => ['prepared', 'approved'].includes(x.state));
  const k = keystore.reports!;
  const pk = (c.report as { reporter_pk?: string }).reporter_pk;
  const channels = refs.filter((x) => x.kind === 'channel' && x.active);

  async function prepare() {
    if (!body || !f.notes || !f.contacts || !f.pii || f.recipient.trim().length < 3) return toast('Заполните адресата и подтвердите все пункты проверки', true);
    setBusy('Формируем пакет…');
    try {
      const { buildPackage, encryptPackage } = await import('./package');
      const r = c.report;
      const { bytes, sha } = await buildPackage({
        code: r.code, category: LABELS.categories[r.category], sphere: refs.find((x) => x.kind === 'sphere' && x.key === r.sphere)?.label_ru ?? r.sphere,
        region: ru.regions[r.region], period: r.event_period, createdAt: r.created_at, body,
        files: c.files.map((x) => ({ id: x.id, kind: x.kind, mime: x.mime, size: x.size_bytes, sha256_original: x.sha256_original, sha256_clean: x.sha256_clean, processing: x.processing, scan_status: x.scan_status })),
        events: c.events, access: c.access, recipient: f.recipient.trim(), channel: channels.find((x) => x.key === f.channel)?.label_ru ?? f.channel, preparedBy: me.staff!.name,
      });
      setBusy('Шифруем и отправляем на согласование…');
      const enc = await encryptPackage(bytes, k.publicKeyB64);
      await api(`/cases/${r.id}/transfers`, { body: {
        recipient: f.recipient.trim(), channel: f.channel, packageSha256: sha,
        manifest: { files: c.files.map((x) => ({ id: x.id, sha256: x.sha256_clean, mime: x.mime, size: x.size_bytes })), includesInternalNotes: false, includesContacts: false, normalizedFilesNotice: true },
        leakCheck: true, ...enc,
      } });
      toast('Пакет отправлен на одобрение второму сотруднику');
      onChange();
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(''); }
  }

  return (
    <>
      {c.transfers.length > 0 && (
        <table className="tbl">
          <thead><tr><th>Адресат</th><th>Канал</th><th>Состояние</th><th>Пакет SHA-256</th></tr></thead>
          <tbody>{c.transfers.map((x) => (
            <tr key={x.id}><td>{x.recipient}<br /><span className="muted small">подготовил {x.prepared_name}, {fmt(x.created_at)}</span></td>
              <td>{channels.find((ch) => ch.key === x.channel)?.label_ru ?? x.channel}</td>
              <td>{({ prepared: 'Ожидает одобрения', approved: `Одобрено (${x.approved_name})`, rejected: 'Отклонено', sent: `Передано ${x.sent_on}${x.outgoing_ref ? `, исх. ${x.outgoing_ref}` : ''}`, cancelled: 'Отменено' } as Record<string, string>)[x.state]}</td>
              <td><code className="small">{x.package_sha256.slice(0, 16)}…</code></td></tr>
          ))}</tbody>
        </table>
      )}

      {c.report.status !== 'transfer_prep' && !active && <p className="muted">Подготовка передачи доступна юристу в статусе «Готовится передача».</p>}

      {isLawyer && c.report.status === 'transfer_prep' && !active && (
        <form className="panel-form" onSubmit={(e) => { e.preventDefault(); prepare(); }}>
          <h3>Подготовить пакет</h3>
          <label className="field"><span className="lbl">Адресат</span><input type="text" value={f.recipient} onChange={(e) => setF({ ...f, recipient: e.target.value })} placeholder="Например: Служба по противодействию коррупции КНБ, … (проверьте актуальность)" required /></label>
          <label className="field"><span className="lbl">Канал</span><select value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>{channels.map((ch) => <option key={ch.key} value={ch.key}>{ch.label_ru}</option>)}</select></label>
          <fieldset className="fs"><legend>Проверка утечки перед формированием</legend>
            <label className="check"><input type="checkbox" checked={f.notes} onChange={(e) => setF({ ...f, notes: e.target.checked })} /><span>Внутренние заметки в пакет не включаются</span></label>
            <label className="check"><input type="checkbox" checked={f.contacts} onChange={(e) => setF({ ...f, contacts: e.target.checked })} /><span>Контакты заявителя в пакет не включаются</span></label>
            <label className="check"><input type="checkbox" checked={f.pii} onChange={(e) => setF({ ...f, pii: e.target.checked })} /><span>Я проверил описание и файлы на лишние персональные и служебные данные</span></label>
          </fieldset>
          <button className="btn small" disabled={Boolean(busy)}>{busy || 'Сформировать и отправить на одобрение'}</button>
        </form>
      )}

      {active?.state === 'prepared' && <p className="notice info">Пакет ожидает одобрения другим юристом или аудитором (раздел «Согласования»). Свой пакет одобрить нельзя.</p>}
      {active && isLawyer && (
        <button type="button" className="btn ghost small" onClick={async () => { try { await api(`/transfers/${active.id}/cancel`, { body: {} }); onChange(); } catch (e) { toast(errMsg(e), true); } }}>Отменить передачу</button>
      )}

      {active?.state === 'approved' && isLawyer && pk && (
        <form className="panel-form" onSubmit={async (e) => {
          e.preventDefault();
          if (!sent.msg.trim()) return toast('Напишите сообщение заявителю', true);
          try {
            await api(`/transfers/${active.id}/sent`, { body: { sentOn: sent.sentOn, outgoingRef: sent.outgoingRef || undefined, ctOrg: sealText(sent.msg.trim(), k.publicKeyB64), ctReporter: sealText(sent.msg.trim(), pk) } });
            toast('Передача зафиксирована'); onChange();
          } catch (ex) { toast(errMsg(ex), true); }
        }}>
          <h3>Зафиксировать факт передачи</h3>
          <p className="small muted">Статус «Передано» появится только после этой записи. Укажите фактическую дату и исходящий номер, если он есть.</p>
          <div className="row2">
            <label className="field"><span className="lbl">Дата передачи</span><input type="date" value={sent.sentOn} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setSent({ ...sent, sentOn: e.target.value })} required /></label>
            <label className="field"><span className="lbl">Исходящий номер</span><input type="text" value={sent.outgoingRef} onChange={(e) => setSent({ ...sent, outgoingRef: e.target.value })} /></label>
          </div>
          <label className="field"><span className="lbl">Сообщение заявителю</span><TemplatePicker tpls={tpls} lang={c.report.lang} onPick={(m) => setSent({ ...sent, msg: m })} /><textarea rows={3} value={sent.msg} onChange={(e) => setSent({ ...sent, msg: e.target.value })} /></label>
          <button className="btn small">Зафиксировать (нужен код 2FA)</button>
        </form>
      )}
    </>
  );
}

function Vault({ c, me, onDone }: { c: Card; me: Me; onDone: () => void }) {
  const [reason, setReason] = useState('clarify_with_reporter');
  const [contact, setContact] = useState<{ name: string; contact: string } | null>(null);
  const mine = c.approvals.filter((a) => a.kind === 'vault_access' && a.requested_by === me.staff!.id);
  const active = mine.find((a) => a.state === 'approved' && a.valid_until && new Date(a.valid_until) > new Date());
  const pending = mine.find((a) => a.state === 'pending');
  return (
    <div className="side-box">
      <b>Контакт заявителя ({LABELS.anonymity[c.report.anonymity]})</b>
      <p className="small muted">Хранится отдельно, отдельным ключом. Доступ — после одобрения аудитором, на 30 минут, каждое чтение в журнале.</p>
      {contact ? <dl className="kv small"><dt>Имя</dt><dd>{contact.name || '—'}</dd><dt>Контакт</dt><dd>{contact.contact}</dd></dl>
        : active ? (
          <button type="button" className="btn small" onClick={async () => {
            if (!keystore.contacts) return toast('Откройте ключ контактов (раздел «Ключи» или повторный вход)', true);
            try {
              const r = await api(`/cases/${c.report.id}/vault`);
              setContact(openJson(r.contactCt, keystore.contacts.publicKey, keystore.contacts.privateKey));
              setTimeout(() => setContact(null), 5 * 60_000);
            } catch (e) { toast(errMsg(e), true); }
          }}>Показать контакт (до {fmt(active.valid_until)})</button>
        ) : pending ? <p className="small">Запрос ожидает одобрения аудитором.</p> : (
          <form onSubmit={async (e) => { e.preventDefault(); try { await api(`/cases/${c.report.id}/vault/request`, { body: { reasonCode: reason } }); toast('Запрос отправлен аудитору'); onDone(); } catch (ex) { toast(errMsg(ex), true); } }}>
            <select aria-label="Цель доступа" value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(LABELS.vault).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <button className="btn ghost small">Запросить доступ</button>
          </form>
        )}
    </div>
  );
}

function Holds({ c, onDone }: { c: Card; onDone: () => void }) {
  const [reason, setReason] = useState('authority_request');
  const activeHolds = c.holds.filter((h) => !h.released_at);
  return (
    <div className="side-box">
      <b>Legal hold</b>
      {activeHolds.map((h) => (
        <div key={h.id} className="small">{LABELS.holds[h.reason_code]} · {h.set_by_name}, {fmt(h.created_at)}
          <button type="button" className="linkbtn" onClick={async () => { try { await api(`/holds/${h.id}/release`, { body: {} }); onDone(); } catch (e) { toast(errMsg(e), true); } }}>Снять</button></div>
      ))}
      <form onSubmit={async (e) => { e.preventDefault(); try { await api(`/cases/${c.report.id}/holds`, { body: { reasonCode: reason } }); toast('Legal hold установлен'); onDone(); } catch (ex) { toast(errMsg(ex), true); } }}>
        <select aria-label="Основание" value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(LABELS.holds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="btn ghost small">Установить</button>
      </form>
    </div>
  );
}
