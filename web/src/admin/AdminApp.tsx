import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { api as rawApi } from '../lib/api';
import { decryptFile, openJson, openText, rewrapOrgKey, sealText, unlockOrgKey, type OrgKeyRow } from '../lib/crypto';
import { Toasts, toast, Skeleton } from './toast';
import { Seal } from '../components/Seal';
import { findClusters, type Cluster } from './subjects';
import { lazy, Suspense } from 'react';
const KzMap3D = lazy(() => import('../components/KzMap3D').then((m) => ({ default: m.KzMap3D })));
import { useI18n } from '../i18n';
import { KeySetup, Login, Setup, Totp, Unlock, Invite, type Me } from './AdminAuth';
import { keystore, wipeKeys, LABELS } from './keystore';

interface Body { org?: string; city?: string; description?: string; persons?: string; links?: string[] }
interface ListRow {
  id: string; code: string; category: string; sphere: string; region: string; event_period: string | null; anonymity: string; lang: string;
  body_ct: string; status: string; tags: string[]; assignee_id: string | null; assignee_name: string | null; created_at: string; updated_at: string;
  first_response_at: string | null; files: number; last_reporter_msg: string | null;
}

/** Обёртка API: ошибки показываются уведомлением, чтобы действие не «молчало» */
async function api<T = any>(path: string, opts?: Parameters<typeof rawApi>[1]): Promise<T> {
  try {
    return await rawApi<T>(path, opts);
  } catch (e: any) {
    if (opts && (opts.body !== undefined || opts.method)) toast(e?.status === 403 ? 'Недостаточно прав для этого действия.' : 'Не удалось сохранить. Проверьте соединение и повторите.', true);
    throw e;
  }
}

const bodyCache = new Map<string, Body>();
function body(id: string, ct: string): Body {
  if (!bodyCache.has(id) && keystore.reports) bodyCache.set(id, openJson<Body>(ct, keystore.reports.publicKey, keystore.reports.privateKey) ?? {});
  return bodyCache.get(id) ?? {};
}
const fmt = (s: string | null) => (s ? new Date(s).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—');

// ---------- корневой компонент: шаги входа ----------
export default function AdminApp() {
  const [me, setMe] = useState<Me | null>(null);
  const [boot, setBoot] = useState<{ needsSetup: boolean; needsKeys: boolean } | null>(null);
  const [needEnroll, setNeedEnroll] = useState(false);
  const [unlocked, setUnlocked] = useState(Boolean(keystore.reports));

  const refresh = useCallback(async () => {
    const [m, b] = await Promise.all([api<Me>('/api/admin/me'), api('/api/admin/bootstrap')]);
    setMe(m);
    setBoot(b);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  // автовыход при простое (ТЗ 6.2)
  useEffect(() => {
    if (!me?.staff) return;
    let timer: number;
    const reset = () => { clearTimeout(timer); timer = window.setTimeout(logout, me.idleMinutes * 60_000); };
    const ev = ['mousemove', 'keydown', 'click', 'touchstart'];
    ev.forEach((e) => window.addEventListener(e, reset));
    reset();
    return () => { clearTimeout(timer); ev.forEach((e) => window.removeEventListener(e, reset)); };
  }, [me?.staff?.id]);

  async function logout() {
    wipeKeys();
    bodyCache.clear();
    await api('/api/admin/logout', { body: {} }).catch(() => {});
    setUnlocked(false);
    refresh();
  }

  if (!me || !boot) return <main className="auth"><div className="auth-box">Загрузка…</div></main>;
  if (location.pathname.startsWith('/admin/invite') && !me.staff) return <Invite onDone={() => { setNeedEnroll(true); refresh(); }} />;
  if (boot.needsSetup && !me.staff) return <Setup onDone={() => { setNeedEnroll(true); refresh(); }} />;
  if (!me.staff) return <Login onPassword={(n) => { setNeedEnroll(n); refresh(); }} />;
  if (me.stage === 'password') return <Totp enroll={needEnroll} onDone={refresh} />;
  if (boot.needsKeys) {
    if (me.staff.role !== 'admin') return <main className="auth"><div className="auth-box">Ключи шифрования ещё не созданы. Попросите администратора завершить настройку.</div></main>;
    return <KeySetup onDone={refresh} />;
  }
  if (!unlocked) return <Unlock me={me} onDone={() => setUnlocked(true)} />;
  return <Panel me={me} onLogout={logout} />;
}

// ---------- оболочка панели ----------
function Panel({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const isAdmin = me.staff!.role === 'admin';
  return (
    <div className="adm">
      <aside className="adm-side">
        <p className="logo"><Seal size={28} /><b>NAMYS</b></p>
        <nav>
          <NavLink to="/admin" end>Обращения</NavLink>
          <NavLink to="/admin/subjects">Повторяющиеся фигуранты</NavLink>
          <NavLink to="/admin/stats">Статистика</NavLink>
          {isAdmin && <NavLink to="/admin/staff">Сотрудники</NavLink>}
          {isAdmin && <NavLink to="/admin/templates">Шаблоны ответов</NavLink>}
          {isAdmin && <NavLink to="/admin/audit">Журнал действий</NavLink>}
          {me.staff!.role !== 'moderator' && <NavLink to="/admin/keys">Ключи шифрования</NavLink>}
        </nav>
        <div className="adm-user">
          <b>{me.staff!.name}</b>
          <span>{LABELS.roles[me.staff!.role]}</span>
          <button className="btn small ghost" onClick={onLogout}>Выйти</button>
        </div>
      </aside>
      <main className="adm-main">
        <Routes>
          <Route index element={<ReportsList me={me} />} />
          <Route path="reports/:id" element={<ReportCard me={me} />} />
          <Route path="reports/:id/print" element={<PrintView />} />
          <Route path="subjects" element={<Subjects />} />
          <Route path="stats" element={<AdminStats />} />
          <Route path="staff" element={<Staff me={me} />} />
          <Route path="templates" element={<Templates />} />
          <Route path="audit" element={<Audit />} />
          <Route path="keys" element={<Keys me={me} />} />
          <Route path="*" element={<p>Раздел не найден. <Link to="/admin">К обращениям</Link></p>} />
        </Routes>
      </main>
      <Toasts />
    </div>
  );
}

// ---------- список обращений ----------
function ReportsList({ me }: { me: Me }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<ListRow[] | null>(null);
  const [f, setF] = useState({ status: 'open', category: '', region: '', tag: '', q: '', mine: false });
  const nav = useNavigate();
  useEffect(() => { api('/api/admin/reports').then((r) => setRows(r.reports)); }, []);

  const filtered = useMemo(() => {
    if (!rows) return [];
    const q = f.q.trim().toLowerCase();
    return rows.filter((r) => {
      if (f.status === 'open' && ['resolved', 'closed', 'rejected'].includes(r.status)) return false;
      if (f.status && f.status !== 'open' && r.status !== f.status) return false;
      if (f.category && r.category !== f.category) return false;
      if (f.region && r.region !== f.region) return false;
      if (f.tag && !r.tags.includes(f.tag)) return false;
      if (f.mine && r.assignee_id !== me.staff!.id) return false;
      if (q) {
        const b = body(r.id, r.body_ct);
        const hay = `${r.code} ${b.org ?? ''} ${b.city ?? ''} ${b.description ?? ''} ${b.persons ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, f]);

  const overdue = (r: ListRow) => !r.first_response_at && Date.now() - new Date(r.created_at).getTime() > 3 * 86400_000;

  return (
    <>
      <div className="adm-head">
        <h1>Обращения</h1>
        <span className="muted">{rows ? `${filtered.length} из ${rows.length}` : 'Загрузка…'}</span>
      </div>
      <div className="filters">
        <input type="search" placeholder="Поиск по тексту, организации, коду" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="open">Все открытые</option>
          <option value="">Все</option>
          {Object.keys(t.statuses).map((s) => <option key={s} value={s}>{t.statuses[s][0]}</option>)}
        </select>
        <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
          <option value="">Все категории</option>
          {Object.keys(t.categories).map((c) => <option key={c} value={c}>{t.categories[c][0]}</option>)}
        </select>
        <select value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })}>
          <option value="">Все регионы</option>
          {Object.keys(t.regions).map((r) => <option key={r} value={r}>{t.regions[r]}</option>)}
        </select>
        <select value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })}>
          <option value="">Любые метки</option>
          {Object.keys(LABELS.tags).map((k) => <option key={k} value={k}>{LABELS.tags[k]}</option>)}
        </select>
        <label className="check small"><input type="checkbox" checked={f.mine} onChange={(e) => setF({ ...f, mine: e.target.checked })} /> Только мои</label>
      </div>
      {!rows && <Skeleton />}
      {rows && !filtered.length && <p className="muted" style={{ padding: '32px 0' }}>Обращений по этим условиям нет. Сбросьте фильтры или дождитесь новых.</p>}
      {filtered.length > 0 && (
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Код</th><th>Категория</th><th>Организация</th><th>Регион</th><th>Поступило</th><th>Статус</th><th>Ответственный</th></tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const b = body(r.id, r.body_ct);
                return (
                  <tr key={r.id} onClick={() => nav(`/admin/reports/${r.id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && nav(`/admin/reports/${r.id}`)}>
                    <td className="code">{r.code.slice(4)}{r.tags.map((tg) => <span key={tg} className={`chip chip-${tg}`}>{LABELS.tags[tg]}</span>)}</td>
                    <td>{t.categories[r.category][0]}</td>
                    <td className="clip">{b.org || <span className="muted">{t.spheres[r.sphere]}</span>}</td>
                    <td>{t.regions[r.region]}</td>
                    <td>{fmt(r.created_at)}{overdue(r) && <span className="chip chip-urgent">Нет ответа 3 дня</span>}</td>
                    <td><span className={`st st-${r.status}`}>{t.statuses[r.status][0]}</span>
                      {r.last_reporter_msg && (!r.first_response_at || r.last_reporter_msg > r.updated_at) && <span className="chip">Новое сообщение</span>}</td>
                    <td>{r.assignee_name ?? <span className="muted">не назначен</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ---------- карточка обращения ----------
interface Card {
  report: ListRow & { transfer_agency: string | null; transfer_ref: string | null; transfer_date: string | null; reporter_pk: string };
  messages: { id: string; author: string; kind: string; status: string | null; ct_org: string; created_at: string; staff_name: string | null }[];
  notes: { id: string; ct_org: string; created_at: string; staff_name: string | null }[];
  files: { id: string; message_id: string | null; kind: string; mime: string; size_bytes: number; name_ct: string; scan_status: string; created_at: string }[];
  contactCt: string | null;
  hasContact: boolean;
}

function trigrams(s: string) {
  const n = s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ');
  const set = new Set<string>();
  for (let i = 0; i < n.length - 2; i++) set.add(n.slice(i, i + 3));
  return set;
}
function similarity(a: string, b: string) {
  const A = trigrams(a), B = trigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  A.forEach((x) => { if (B.has(x)) inter++; });
  return inter / (A.size + B.size - inter);
}

function ReportCard({ me }: { me: Me }) {
  const { id } = useParams();
  const { t } = useI18n();
  const nav = useNavigate();
  const [c, setC] = useState<Card | null>(null);
  const [staff, setStaff] = useState<{ id: string; display_name: string; role: string; is_active: boolean }[]>([]);
  const [templates, setTemplates] = useState<{ id: string; title: string; body_ru: string; body_kk: string }[]>([]);
  const [similar, setSimilar] = useState<{ id: string; code: string; score: number }[]>([]);
  const [reply, setReply] = useState('');
  const [status, setStatus] = useState({ to: '', comment: '' });
  const [note, setNote] = useState('');
  const [transfer, setTransfer] = useState({ agency: '', ref: '', date: new Date().toISOString().slice(0, 10) });
  const [preview, setPreview] = useState<Record<string, { url: string; mime: string; name: string }>>({});
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    const r = await api<Card>(`/api/admin/reports/${id}`);
    setC(r);
    setTransfer((tr) => ({ ...tr, agency: r.report.transfer_agency ?? '', ref: r.report.transfer_ref ?? '' }));
  }, [id]);
  useEffect(() => {
    load().catch(() => setErr('Обращение не найдено или нет доступа.'));
    api('/api/admin/staff').then((r) => setStaff(r.staff));
    api('/api/admin/templates').then((r) => setTemplates(r.templates));
  }, [load]);

  // поиск похожих обращений среди загруженных (на стороне браузера: сервер текстов не видит)
  useEffect(() => {
    if (!c) return;
    const mine = body(c.report.id, c.report.body_ct).description ?? '';
    api('/api/admin/reports').then((r: { reports: ListRow[] }) => {
      setSimilar(r.reports.filter((x) => x.id !== c.report.id)
        .map((x) => ({ id: x.id, code: x.code, score: similarity(mine, body(x.id, x.body_ct).description ?? '') }))
        .filter((x) => x.score > 0.3).sort((a, b) => b.score - a.score).slice(0, 5));
    });
  }, [c?.report.id]);

  useEffect(() => () => Object.values(preview).forEach((p) => URL.revokeObjectURL(p.url)), []);

  if (err) return <p className="error">{err}</p>;
  if (!c || !keystore.reports) return <Skeleton rows={8} />;

  const org = keystore.reports;
  const r = c.report;
  const b = body(r.id, r.body_ct);
  const open = (ct: string) => openText(ct, org.publicKey, org.privateKey) ?? '[не удалось расшифровать]';
  const contact = c.contactCt && keystore.contacts ? openJson<{ name: string; contact: string }>(c.contactCt, keystore.contacts.publicKey, keystore.contacts.privateKey) : null;
  const both = (text: string) => ({ ctOrg: sealText(text, org.publicKeyB64), ctReporter: sealText(text, r.reporter_pk) });
  const canTransfer = me.staff!.role !== 'moderator';

  async function sendReply() {
    if (!reply.trim()) return;
    await api(`/api/admin/reports/${id}/messages`, { body: both(reply.trim()) });
    setReply('');
    toast('Ответ отправлен заявителю');
    load();
  }
  async function changeStatus() {
    if (!status.to || status.comment.trim().length < 3) return setErr('Выберите статус и напишите комментарий для заявителя.');
    setErr('');
    await api(`/api/admin/reports/${id}/status`, { body: { status: status.to, ...both(status.comment.trim()) } });
    setStatus({ to: '', comment: '' });
    toast('Статус сохранён, заявитель увидит комментарий');
    load();
  }
  async function addNote() {
    if (!note.trim()) return;
    await api(`/api/admin/reports/${id}/notes`, { body: { ctOrg: sealText(note.trim(), org.publicKeyB64) } });
    setNote('');
    toast('Заметка добавлена');
    load();
  }
  async function toggleTag(tag: string) {
    const tags = r.tags.includes(tag) ? r.tags.filter((x) => x !== tag) : [...r.tags, tag];
    await api(`/api/admin/reports/${id}/tags`, { body: { tags } });
    load();
  }
  async function assign(userId: string | null) {
    await api(`/api/admin/reports/${id}/assign`, { body: { userId } });
    toast(userId ? 'Ответственный назначен' : 'Обращение возвращено в очередь');
    load();
  }
  async function saveTransfer() {
    await api(`/api/admin/reports/${id}/transfer`, { body: transfer });
    toast('Передача отмечена');
    load();
  }
  async function viewFile(f: Card['files'][number]) {
    if (preview[f.id]) return;
    const res = await fetch(`/api/admin/files/${f.id}`, { credentials: 'same-origin' });
    if (!res.ok) return setErr('Не удалось получить файл.');
    const plain = await decryptFile(await res.arrayBuffer(), res.headers.get('x-key-sealed')!, res.headers.get('x-iv')!, org);
    const url = URL.createObjectURL(new Blob([plain], { type: f.mime }));
    setPreview((p) => ({ ...p, [f.id]: { url, mime: f.mime, name: open(f.name_ct) } }));
  }
  async function del() {
    if (!confirm('Удалить обращение со всеми файлами и перепиской? Действие попадёт в журнал.')) return;
    await api(`/api/admin/reports/${id}`, { method: 'DELETE' });
    nav('/admin');
  }

  const fileBlock = (files: Card['files']) => files.length > 0 && (
    <ul className="files">
      {files.map((f) => (
        <li key={f.id}>
          <div className="file-row">
            <span>{({ image: 'Фото', video: 'Видео', audio: 'Аудио', document: 'Документ' } as Record<string, string>)[f.kind]}, {Math.ceil(f.size_bytes / 1024)} КБ
              {f.scan_status === 'clean' ? <span className="chip">проверен на вирусы</span> : <span className="chip">без антивируса</span>}</span>
            {!preview[f.id] && <button className="btn small ghost" onClick={() => viewFile(f)}>Расшифровать и открыть</button>}
          </div>
          {preview[f.id] && (
            <div className="preview">
              {f.kind === 'image' && <img src={preview[f.id].url} alt="Вложение заявителя" />}
              {f.kind === 'video' && <video src={preview[f.id].url} controls />}
              {f.kind === 'audio' && <audio src={preview[f.id].url} controls />}
              {f.mime === 'application/pdf' && <iframe src={preview[f.id].url} title="PDF" />}
              <a className="small" href={preview[f.id].url} download={preview[f.id].name}>Сохранить на компьютер</a>
            </div>
          )}
        </li>
      ))}
    </ul>
  );

  const lang = r.lang === 'kk' ? 'kk' : 'ru';

  return (
    <div className="card-grid">
      <div>
        <p className="small"><Link to="/admin">Все обращения</Link></p>
        <div className="adm-head">
          <h1>{t.categories[r.category][0]}</h1>
          <span className={`st st-${r.status}`}>{t.statuses[r.status][0]}</span>
        </div>
        <dl className="meta-list">
          <div><dt>Код</dt><dd className="code">{r.code}</dd></div>
          <div><dt>Сфера</dt><dd>{t.spheres[r.sphere]}</dd></div>
          <div><dt>Регион</dt><dd>{t.regions[r.region]}{b.city ? `, ${b.city}` : ''}</dd></div>
          <div><dt>Период</dt><dd>{r.event_period || '—'}</dd></div>
          <div><dt>Поступило</dt><dd>{fmt(r.created_at)}</dd></div>
          <div><dt>Режим</dt><dd>{LABELS.anonymity[r.anonymity]}</dd></div>
          <div><dt>Язык</dt><dd>{({ kk: 'казахский', ru: 'русский', en: 'английский' } as Record<string, string>)[r.lang] ?? r.lang}</dd></div>
        </dl>

        <section className="block">
          <h2>Организация</h2>
          <p>{b.org || '—'}</p>
          <h2>Описание</h2>
          <p className="pre">{b.description}</p>
          {b.persons && <><h2>Причастные лица</h2><p className="pre">{b.persons}</p></>}
          {b.links && b.links.length > 0 && <><h2>Ссылки</h2><ul>{b.links.map((l) => <li key={l} className="clip">{l}</li>)}</ul>
            <p className="small muted">Ссылки не открываются автоматически: проверьте адрес, прежде чем переходить.</p></>}
          <h2>Доказательства</h2>
          {fileBlock(c.files.filter((f) => !f.message_id)) || <p className="muted">Файлов нет.</p>}
        </section>

        {c.hasContact && (
          <section className="block">
            <h2>Контакт заявителя</h2>
            {me.staff!.role === 'moderator' ? <p className="muted">Контакт виден только юристу.</p>
              : !keystore.contacts ? <p className="muted">Откройте ключ контактов при входе, чтобы увидеть контакт.</p>
              : contact ? <p>{contact.name}, {contact.contact}</p> : <p className="muted">Контакт не указан.</p>}
          </section>
        )}

        <section className="block">
          <h2>Переписка с заявителем</h2>
          <div className="chat">
            {!c.messages.length && <p className="muted">Сообщений пока нет.</p>}
            {c.messages.map((m) => (
              <div key={m.id} className={`msg ${m.author === 'staff' ? 'me' : ''} ${m.kind === 'status' ? 'status' : ''}`}>
                <div className="meta">
                  {m.author === 'reporter' ? 'Заявитель' : m.staff_name ?? 'Сотрудник'}, {fmt(m.created_at)}
                  {m.kind === 'status' && m.status && `. Статус: ${t.statuses[m.status][0]}`}
                </div>
                {open(m.ct_org)}
                {fileBlock(c.files.filter((f) => f.message_id === m.id))}
              </div>
            ))}
          </div>
          <label className="field" style={{ marginBottom: 10 }}>
            <span className="lbl">Ответ заявителю</span>
            <textarea style={{ minHeight: 110 }} value={reply} onChange={(e) => setReply(e.target.value)} />
          </label>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn small" onClick={sendReply} disabled={!reply.trim()}>Отправить заявителю</button>
            <select className="tpl" value="" onChange={(e) => {
              const tp = templates.find((x) => x.id === e.target.value);
              if (tp) setReply(lang === 'kk' ? tp.body_kk : tp.body_ru);
            }}>
              <option value="">Вставить шаблон ({lang === 'kk' ? 'KZ' : 'RU'})</option>
              {templates.map((tp) => <option key={tp.id} value={tp.id}>{tp.title}</option>)}
            </select>
          </div>
        </section>
      </div>

      <aside className="card-side">
        <section className="block">
          <h2>Статус</h2>
          <select value={status.to} onChange={(e) => setStatus({ ...status, to: e.target.value })}>
            <option value="">Сменить статус…</option>
            {Object.keys(t.statuses).filter((s) => s !== r.status).map((s) => <option key={s} value={s}>{t.statuses[s][0]}</option>)}
          </select>
          {status.to && (
            <>
              <textarea style={{ minHeight: 90, marginTop: 10 }} placeholder="Комментарий увидит заявитель" value={status.comment} onChange={(e) => setStatus({ ...status, comment: e.target.value })} />
              <button className="btn small" style={{ marginTop: 10 }} onClick={changeStatus}>Сохранить статус</button>
            </>
          )}
          {err && <p className="error">{err}</p>}
        </section>

        <section className="block">
          <h2>Ответственный</h2>
          {me.staff!.role === 'moderator' ? (
            r.assignee_id === me.staff!.id
              ? <button className="btn small ghost" onClick={() => assign(null)}>Вернуть в очередь</button>
              : <button className="btn small" onClick={() => assign(me.staff!.id)}>Взять себе</button>
          ) : (
            <select value={r.assignee_id ?? ''} onChange={(e) => assign(e.target.value || null)}>
              <option value="">Не назначен</option>
              {staff.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.display_name} ({LABELS.roles[s.role]})</option>)}
            </select>
          )}
          {r.assignee_name && <p className="small muted" style={{ marginTop: 6 }}>Сейчас: {r.assignee_name}</p>}
        </section>

        <section className="block">
          <h2>Метки</h2>
          <div className="tags">
            {Object.keys(LABELS.tags).map((tag) => (
              <button key={tag} className={`chip-btn ${r.tags.includes(tag) ? 'on' : ''}`} onClick={() => toggleTag(tag)} aria-pressed={r.tags.includes(tag)}>{LABELS.tags[tag]}</button>
            ))}
          </div>
        </section>

        {similar.length > 0 && (
          <section className="block">
            <h2>Похожие обращения</h2>
            <ul className="plain">{similar.map((s) => <li key={s.id}><Link to={`/admin/reports/${s.id}`}>{s.code}</Link> <span className="muted small">совпадение {Math.round(s.score * 100)}%</span></li>)}</ul>
          </section>
        )}

        {canTransfer && (
          <section className="block">
            <h2>Передача в орган</h2>
            <input type="text" placeholder="Орган, например: Антикоррупционная служба по г. Алматы" value={transfer.agency} onChange={(e) => setTransfer({ ...transfer, agency: e.target.value })} />
            <div className="row2" style={{ marginTop: 8 }}>
              <input type="text" placeholder="Исх. номер" value={transfer.ref} onChange={(e) => setTransfer({ ...transfer, ref: e.target.value })} />
              <input type="date" value={transfer.date} onChange={(e) => setTransfer({ ...transfer, date: e.target.value })} />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <button className="btn small" onClick={saveTransfer} disabled={transfer.agency.length < 2}>Отметить передачу</button>
              <Link className="btn small ghost" to={`/admin/reports/${id}/print`}>Подготовить пакет</Link>
            </div>
            {r.transfer_agency && <p className="small muted" style={{ marginTop: 8 }}>Передано: {r.transfer_agency}, № {r.transfer_ref || '—'}, {r.transfer_date?.slice(0, 10)}</p>}
          </section>
        )}

        <section className="block">
          <h2>Внутренние заметки</h2>
          <p className="small muted">Заявитель их не видит.</p>
          {c.notes.map((n) => (
            <div key={n.id} className="note"><div className="meta">{n.staff_name}, {fmt(n.created_at)}</div>{open(n.ct_org)}</div>
          ))}
          <textarea style={{ minHeight: 70, marginTop: 8 }} value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn small ghost" style={{ marginTop: 8 }} onClick={addNote} disabled={!note.trim()}>Добавить заметку</button>
        </section>

        {me.staff!.role === 'admin' && <button className="btn danger small" onClick={del}>Удалить обращение</button>}
      </aside>
    </div>
  );
}

// ---------- пакет для передачи (печать в PDF из браузера) ----------
function PrintView() {
  const { id } = useParams();
  const { t } = useI18n();
  const [c, setC] = useState<Card | null>(null);
  const [images, setImages] = useState<string[]>([]);
  useEffect(() => {
    (async () => {
      const r = await api<Card>(`/api/admin/reports/${id}`);
      await api(`/api/admin/reports/${id}/export`, { body: {} });
      setC(r);
      const urls: string[] = [];
      for (const f of r.files.filter((x) => x.kind === 'image')) {
        const res = await fetch(`/api/admin/files/${f.id}`, { credentials: 'same-origin' });
        const plain = await decryptFile(await res.arrayBuffer(), res.headers.get('x-key-sealed')!, res.headers.get('x-iv')!, keystore.reports!);
        urls.push(URL.createObjectURL(new Blob([plain], { type: f.mime })));
      }
      setImages(urls);
    })();
  }, [id]);
  if (!c) return <p>Готовим пакет…</p>;
  const b = body(c.report.id, c.report.body_ct);
  const kinds = c.files.reduce<Record<string, number>>((a, f) => ({ ...a, [f.kind]: (a[f.kind] ?? 0) + 1 }), {});
  return (
    <div className="print">
      <div className="no-print" style={{ display: 'flex', gap: 10, marginBottom: 24 }}>
        <button className="btn small" onClick={() => window.print()}>Печать или сохранить в PDF</button>
        <Link className="btn small ghost" to={`/admin/reports/${id}`}>Назад к карточке</Link>
      </div>
      <p className="small">Сопроводительный материал сервиса NAMYS. Сведения о заявителе не передаются{c.report.anonymity === 'open' ? ' (кроме режима «Открыто» — по согласию)' : ''}.</p>
      <h1 style={{ fontSize: 26, margin: '12px 0 20px' }}>Сообщение о возможном коррупционном правонарушении</h1>
      <table className="print-meta"><tbody>
        <tr><th>Вид нарушения</th><td>{t.categories[c.report.category][0]}</td></tr>
        <tr><th>Сфера</th><td>{t.spheres[c.report.sphere]}</td></tr>
        <tr><th>Организация</th><td>{b.org || '—'}</td></tr>
        <tr><th>Регион</th><td>{t.regions[c.report.region]}{b.city ? `, ${b.city}` : ''}</td></tr>
        <tr><th>Период события</th><td>{c.report.event_period || '—'}</td></tr>
        <tr><th>Причастные лица</th><td>{b.persons || '—'}</td></tr>
      </tbody></table>
      <h2 style={{ fontSize: 18, margin: '24px 0 8px' }}>Описание</h2>
      <p className="pre">{b.description}</p>
      {b.links && b.links.length > 0 && <><h2 style={{ fontSize: 18, margin: '24px 0 8px' }}>Ссылки</h2><ul>{b.links.map((l) => <li key={l}>{l}</li>)}</ul></>}
      <h2 style={{ fontSize: 18, margin: '24px 0 8px' }}>Приложения</h2>
      <p>{Object.entries(kinds).map(([k, n]) => `${({ image: 'фото', video: 'видео', audio: 'аудио', document: 'документы' } as Record<string, string>)[k]}: ${n}`).join('; ') || 'нет'}. Метаданные файлов удалены.</p>
      {images.map((u, i) => <img key={i} src={u} alt={`Приложение ${i + 1}`} style={{ maxWidth: '100%', margin: '16px 0', pageBreakInside: 'avoid' }} />)}
    </div>
  );
}

// ---------- статистика ----------
function AdminStats() {
  const { t } = useI18n();
  const [s, setS] = useState<any>(null);
  useEffect(() => { api('/api/admin/stats').then(setS); }, []);
  if (!s) return <p>Загрузка…</p>;
  const bars = (rows: { key: string; n: number }[], label: (k: string) => string) => {
    const max = Math.max(1, ...rows.map((r) => r.n));
    return <ul className="bars">{rows.map((r) => <li key={r.key}><span>{label(r.key)}</span><span className="bar"><i style={{ width: `${(r.n / max) * 100}%` }} /></span><span className="n">{r.n}</span></li>)}</ul>;
  };
  return (
    <>
      <h1 style={{ marginBottom: 24 }}>Статистика</h1>
      <section className="block" style={{ padding: 8 }}>
        <Suspense fallback={<div className="kzmap wait" style={{ height: 440 }} />}>
          <KzMap3D
            height={440}
            values={Object.fromEntries(s.byRegion.map((r: { key: string; n: number }) => [r.key, r.n]))}
            idle={!s.byRegion.length}
            label={(k) => t.regions[k] ?? k}
            format={(n) => (n ? `${n} обращ.` : 'нет обращений')}
          />
        </Suspense>
      </section>
      <div className="bigfig">
        <div><b>{s.first_h ?? '—'}{s.first_h != null && ' ч'}</b><span>среднее время первой реакции</span></div>
        <div><b>{s.close_d ?? '—'}{s.close_d != null && ' дн'}</b><span>среднее время до закрытия</span></div>
        <div><b>{s.overdue}</b><span>без ответа дольше 3 дней</span></div>
      </div>
      <div className="split">
        <div><h2 style={{ marginBottom: 16 }}>По статусам</h2>{bars(s.byStatus, (k) => t.statuses[k][0])}
          <h2 style={{ margin: '16px 0' }}>По категориям</h2>{bars(s.byCategory, (k) => t.categories[k][0])}</div>
        <div><h2 style={{ marginBottom: 16 }}>По регионам</h2>{bars(s.byRegion, (k) => t.regions[k])}</div>
      </div>
    </>
  );
}

// ---------- сотрудники ----------
function Staff({ me }: { me: Me }) {
  const [list, setList] = useState<any[]>([]);
  const [f, setF] = useState({ email: '', name: '', role: 'moderator' });
  const [invite, setInvite] = useState('');
  const [err, setErr] = useState('');
  const load = () => api('/api/admin/staff').then((r) => setList(r.staff));
  useEffect(() => { load(); }, []);
  return (
    <>
      <h1 style={{ marginBottom: 24 }}>Сотрудники</h1>
      <table className="tbl static">
        <thead><tr><th>Имя</th><th>E-mail</th><th>Роль</th><th>2FA</th><th></th></tr></thead>
        <tbody>
          {list.map((u) => (
            <tr key={u.id} className={u.is_active ? '' : 'off'}>
              <td>{u.display_name}{u.invited && <span className="chip">приглашён</span>}</td>
              <td>{u.email}</td>
              <td>{u.id === me.staff!.id ? LABELS.roles[u.role] : (
                <select value={u.role} onChange={async (e) => { await api(`/api/admin/staff/${u.id}`, { body: { role: e.target.value } }); load(); }}>
                  {Object.keys(LABELS.roles).map((r) => <option key={r} value={r}>{LABELS.roles[r]}</option>)}
                </select>)}</td>
              <td>{u.totp_enabled ? 'включена' : 'нет'}</td>
              <td>{u.id !== me.staff!.id && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn small ghost" onClick={async () => { await api(`/api/admin/staff/${u.id}`, { body: { isActive: !u.is_active } }); load(); }}>{u.is_active ? 'Отключить' : 'Включить'}</button>
                  {u.totp_enabled && <button className="btn small ghost" onClick={async () => { await api(`/api/admin/staff/${u.id}`, { body: { resetTotp: true } }); load(); }}>Сбросить 2FA</button>}
                </div>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="block" style={{ maxWidth: 520, marginTop: 32 }}>
        <h2>Пригласить сотрудника</h2>
        <form onSubmit={async (e) => {
          e.preventDefault();
          setErr('');
          try { const r = await api('/api/admin/staff', { body: f }); setInvite(r.inviteUrl); setF({ email: '', name: '', role: 'moderator' }); toast('Приглашение создано'); load(); }
          catch (ex: any) { setErr(ex.code === 'exists' ? 'Сотрудник с таким e-mail уже есть.' : 'Проверьте поля.'); }
        }}>
          <label className="field"><span className="lbl">Имя</span><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
          <label className="field"><span className="lbl">E-mail</span><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
          <label className="field"><span className="lbl">Роль</span>
            <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.keys(LABELS.roles).map((r) => <option key={r} value={r}>{LABELS.roles[r]}</option>)}</select></label>
          {err && <p className="error">{err}</p>}
          <button className="btn small">Создать приглашение</button>
        </form>
        {invite && (
          <div className="notice" style={{ marginTop: 16 }}>
            Передайте ссылку сотруднику лично или через защищённый мессенджер. Она действует 72 часа и открывается один раз.
            <input type="text" readOnly value={invite} onFocus={(e) => e.target.select()} style={{ marginTop: 8 }} />
            Пароли ключей шифрования сообщите отдельно.
          </div>
        )}
      </section>
    </>
  );
}

// ---------- шаблоны ----------
function Templates() {
  const [list, setList] = useState<any[]>([]);
  const [f, setF] = useState({ title: '', bodyRu: '', bodyKk: '' });
  const load = () => api('/api/admin/templates').then((r) => setList(r.templates));
  useEffect(() => { load(); }, []);
  return (
    <>
      <h1 style={{ marginBottom: 24 }}>Шаблоны ответов</h1>
      {list.map((tp) => (
        <section key={tp.id} className="block">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <h2>{tp.title}</h2>
            <button className="btn small ghost" onClick={async () => { if (confirm('Удалить шаблон?')) { await api(`/api/admin/templates/${tp.id}`, { method: 'DELETE' }); load(); } }}>Удалить</button>
          </div>
          <div className="row2"><p className="small"><b>RU.</b> {tp.body_ru}</p><p className="small" lang="kk"><b>KZ.</b> {tp.body_kk}</p></div>
        </section>
      ))}
      <section className="block" style={{ maxWidth: 720 }}>
        <h2>Новый шаблон</h2>
        <form onSubmit={async (e) => { e.preventDefault(); await api('/api/admin/templates', { body: f }); setF({ title: '', bodyRu: '', bodyKk: '' }); toast('Шаблон сохранён'); load(); }}>
          <label className="field"><span className="lbl">Название</span><input type="text" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></label>
          <label className="field"><span className="lbl">Текст на русском</span><textarea style={{ minHeight: 90 }} value={f.bodyRu} onChange={(e) => setF({ ...f, bodyRu: e.target.value })} required /></label>
          <label className="field"><span className="lbl">Текст на казахском</span><textarea style={{ minHeight: 90 }} lang="kk" value={f.bodyKk} onChange={(e) => setF({ ...f, bodyKk: e.target.value })} required /></label>
          <button className="btn small">Сохранить шаблон</button>
        </form>
      </section>
    </>
  );
}

// ---------- журнал ----------
function Audit() {
  const [d, setD] = useState<{ intact: boolean; entries: any[] } | null>(null);
  useEffect(() => { api('/api/admin/audit').then(setD); }, []);
  if (!d) return <p>Загрузка…</p>;
  return (
    <>
      <div className="adm-head">
        <h1>Журнал действий</h1>
        <span className={d.intact ? 'ok' : 'error'}>{d.intact ? 'Цепочка записей не нарушена' : 'Цепочка нарушена: журнал изменяли в обход приложения'}</span>
      </div>
      <p className="muted small" style={{ marginBottom: 20 }}>Записи нельзя изменить или удалить: это запрещено на уровне базы данных, а каждая запись содержит хеш предыдущей. Показаны последние 500.</p>
      <div className="table-wrap">
        <table className="tbl static">
          <thead><tr><th>Время</th><th>Сотрудник</th><th>Действие</th><th>Обращение</th><th>Детали</th></tr></thead>
          <tbody>
            {d.entries.map((e) => (
              <tr key={e.id}>
                <td>{fmt(e.created_at)}</td>
                <td>{e.staff_name}</td>
                <td>{LABELS.actions[e.action] ?? e.action}</td>
                <td>{e.report_id ? <Link to={`/admin/reports/${e.report_id}`}>открыть</Link> : '—'}</td>
                <td className="small muted">{Object.entries(e.details ?? {}).map(([k, v]) => `${k}: ${v}`).join('; ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}


// ---------- ключи шифрования: смена пароля ----------
function Keys({ me }: { me: Me }) {
  const [rows, setRows] = useState<OrgKeyRow[]>([]);
  const [purpose, setPurpose] = useState<'reports' | 'contacts'>('reports');
  const [f, setF] = useState({ old: '', a: '', b: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { api('/api/admin/keys').then((r) => setRows(r.keys)); }, []);
  const isAdmin = me.staff!.role === 'admin';
  return (
    <>
      <h1 style={{ marginBottom: 8 }}>Ключи шифрования</h1>
      <p className="muted" style={{ maxWidth: '64ch', marginBottom: 24 }}>
        Смена пароля перешифровывает приватный ключ в этом браузере. Пара ключей остаётся прежней, поэтому старые обращения по-прежнему открываются.
        Меняйте пароль, когда сотрудник с доступом уходит из команды, и сообщите новый пароль остальным лично.
      </p>
      {!isAdmin ? <p className="notice">Менять пароли ключей может только администратор.</p> : (
        <section className="block" style={{ maxWidth: 520 }}>
          <h2>Сменить пароль ключа</h2>
          <form onSubmit={async (e) => {
            e.preventDefault();
            setErr('');
            if (f.a.length < 16) return setErr('Новый пароль — не короче 16 символов.');
            if (f.a !== f.b) return setErr('Новый пароль не совпадает с подтверждением.');
            const row = rows.find((r) => r.purpose === purpose);
            if (!row) return setErr('Ключ не найден.');
            setBusy(true);
            try {
              const k = await unlockOrgKey(row, f.old);
              if (!k) return setErr('Текущий пароль не подошёл.');
              const wrapped = await rewrapOrgKey(k, purpose, f.a);
              await api('/api/admin/keys/rewrap', { body: wrapped });
              setF({ old: '', a: '', b: '' });
              toast('Пароль ключа изменён');
              api('/api/admin/keys').then((r) => setRows(r.keys));
            } finally { setBusy(false); }
          }}>
            <label className="field"><span className="lbl">Ключ</span>
              <select value={purpose} onChange={(e) => setPurpose(e.target.value as 'reports' | 'contacts')}>
                <option value="reports">Ключ обращений</option>
                <option value="contacts">Ключ контактов</option>
              </select></label>
            <label className="field"><span className="lbl">Текущий пароль</span><input type="password" value={f.old} onChange={(e) => setF({ ...f, old: e.target.value })} autoComplete="off" required /></label>
            <label className="field"><span className="lbl">Новый пароль</span><input type="password" value={f.a} onChange={(e) => setF({ ...f, a: e.target.value })} autoComplete="new-password" required /></label>
            <label className="field"><span className="lbl">Ещё раз</span><input type="password" value={f.b} onChange={(e) => setF({ ...f, b: e.target.value })} autoComplete="new-password" required /></label>
            {err && <p className="error">{err}</p>}
            <button className="btn small" disabled={busy}>{busy ? 'Перешифровываем…' : 'Сменить пароль'}</button>
          </form>
        </section>
      )}
    </>
  );
}

// ---------- повторяющиеся фигуранты ----------
function Subjects() {
  const { t } = useI18n();
  const [clusters, setClusters] = useState<Cluster[] | null>(null);
  const [kind, setKind] = useState<'all' | 'person' | 'org'>('all');
  useEffect(() => {
    api('/api/admin/reports').then((r: { reports: ListRow[] }) => {
      setClusters(findClusters(r.reports.map((x) => {
        const b = body(x.id, x.body_ct);
        return { id: x.id, code: x.code, region: x.region, category: x.category, status: x.status, created_at: x.created_at, persons: b.persons, org: b.org };
      })));
    });
  }, []);
  const shown = (clusters ?? []).filter((c) => kind === 'all' || c.kind === kind);
  return (
    <>
      <div className="adm-head">
        <h1>Повторяющиеся фигуранты</h1>
        {clusters && <span className="muted">{shown.length} совпадений</span>}
      </div>
      <p className="muted" style={{ maxWidth: '72ch', marginBottom: 20 }}>
        Лица и организации, которые упоминаются в нескольких обращениях. Сопоставление идёт в этом браузере по расшифрованным текстам и не сохраняется.
        Совпадение — повод проверить внимательнее, а не доказательство: перед передачей в орган сверьте обращения вручную.
      </p>
      <div className="filters">
        {(['all', 'person', 'org'] as const).map((k) => (
          <button key={k} className={`chip-btn ${kind === k ? 'on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {{ all: 'Все', person: 'Лица', org: 'Организации' }[k]}
          </button>
        ))}
      </div>
      {!clusters && <Skeleton />}
      {clusters && !shown.length && <p className="muted" style={{ padding: '24px 0' }}>Пока нет лиц или организаций, которые встречаются больше чем в одном обращении.</p>}
      <div className="clusters">
        {shown.map((c, i) => {
          const regions = [...new Set(c.reports.map((r) => t.regions[r.region]))];
          return (
            <section key={i} className="block cluster">
              <div className="cluster-head">
                <span className="cluster-n">{c.reports.length}</span>
                <div>
                  <h2>{c.label}</h2>
                  <p className="small muted">{c.kind === 'person' ? 'Лицо' : 'Организация'}, {regions.join(', ')}</p>
                  {c.variants.length > 1 && <p className="small muted">Также упоминается как: {c.variants.filter((v) => v !== c.label).join('; ')}</p>}
                </div>
              </div>
              <ul className="plain cluster-list">
                {c.reports.map((r) => (
                  <li key={r.id}>
                    <Link to={`/admin/reports/${r.id}`} className="code">{r.code}</Link>
                    <span>{t.categories[r.category][0]}</span>
                    <span className={`st st-${r.status}`}>{t.statuses[r.status][0]}</span>
                    <span className="muted small">{fmt(r.created_at)}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
