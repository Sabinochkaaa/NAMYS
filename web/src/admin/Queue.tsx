import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errMsg, fmt, LABELS } from './shared';
import { toast, Skeleton } from './toast';
import { keystore } from './keystore';
import { openJson } from '../lib/crypto';
import type { Me } from './AdminAuth';
import { CATEGORIES, REGIONS, STATUSES } from '../constants';
import { ru } from '../i18n/ru';

interface Row {
  id: string; code: string; category: string; sphere: string; region: string; status: string; priority: string; tags: string[];
  anonymity: string; assignee_id: string | null; assignee_name: string | null; created_at: string; sla_due_at: string | null;
  first_response_at: string | null; overdue: boolean; files: number; unread: number; body_ct?: string;
}
interface StaffRow { id: string; display_name: string; role: string; is_active: boolean; totp_enabled: boolean }

/** Очередь (ТЗ v2.0, п. 6.1): фильтры на сервере, сортировка по SLA, пагинация, только разрешённые дела */
export default function Queue({ me }: { me: Me }) {
  const [sp, setSp] = useSearchParams();
  const [data, setData] = useState<{ cases: Row[]; total: number; limit: number; offset: number; contentAccess: boolean } | null>(null);
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [err, setErr] = useState('');
  const canAssign = me.permissions.includes('case.assign');
  const query = sp.toString();

  const load = () => {
    setErr('');
    api(`/cases?${query}`).then(setData).catch((e) => setErr(errMsg(e)));
  };
  useEffect(load, [query]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (canAssign) api('/staff').then((r) => setStaff(r.staff)).catch(() => {}); }, [canAssign]);

  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); n.delete('offset'); setSp(n); };
  const assignees = staff.filter((s) => s.is_active && s.totp_enabled && (s.role === 'moderator' || s.role === 'lawyer'));
  const preview = useMemo(() => {
    const m = new Map<string, string>();
    if (!keystore.reports || !data?.contentAccess) return m;
    for (const r of data.cases) {
      const b = r.body_ct ? openJson<{ description?: string }>(r.body_ct, keystore.reports.publicKey, keystore.reports.privateKey) : null;
      if (b?.description) m.set(r.id, b.description.slice(0, 110));
    }
    return m;
  }, [data]);

  async function assign(id: string, userId: string) {
    try { await api(`/cases/${id}/assign`, { body: { userId: userId || null } }); toast('Ответственный назначен'); load(); }
    catch (e) { toast(errMsg(e), true); }
  }

  const offset = Number(sp.get('offset') ?? 0);
  return (
    <>
      <header className="adm-head">
        <h1>Очередь обращений</h1>
        <p className="muted">{data?.contentAccess ? 'Дела, назначенные вам.' : 'Метаданные всех дел. Содержимое видят только назначенные модераторы и юристы.'}</p>
      </header>

      <form className="filters" onSubmit={(e) => e.preventDefault()} aria-label="Фильтры">
        <select aria-label="Статус" value={sp.get('status') ?? ''} onChange={(e) => set('status', e.target.value)}>
          <option value="">Все статусы</option>{STATUSES.map((s) => <option key={s} value={s}>{LABELS.statuses[s]}</option>)}
        </select>
        <select aria-label="Категория" value={sp.get('category') ?? ''} onChange={(e) => set('category', e.target.value)}>
          <option value="">Все категории</option>{CATEGORIES.map((c) => <option key={c} value={c}>{LABELS.categories[c]}</option>)}
        </select>
        <select aria-label="Регион" value={sp.get('region') ?? ''} onChange={(e) => set('region', e.target.value)}>
          <option value="">Все регионы</option>{REGIONS.map((r) => <option key={r} value={r}>{ru.regions[r]}</option>)}
        </select>
        <select aria-label="Приоритет" value={sp.get('priority') ?? ''} onChange={(e) => set('priority', e.target.value)}>
          <option value="">Любой приоритет</option>{Object.entries(LABELS.priorities).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {canAssign && (
          <select aria-label="Ответственный" value={sp.get('assignee') ?? ''} onChange={(e) => set('assignee', e.target.value)}>
            <option value="">Любой ответственный</option><option value="none">Не назначено</option>
            {assignees.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
          </select>
        )}
        <select aria-label="Метка" value={sp.get('tag') ?? ''} onChange={(e) => set('tag', e.target.value)}>
          <option value="">Любые метки</option>{Object.entries(LABELS.tags).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select aria-label="Вложения" value={sp.get('hasFiles') ?? ''} onChange={(e) => set('hasFiles', e.target.value)}>
          <option value="">С файлами и без</option><option value="1">Есть файлы</option><option value="0">Без файлов</option>
        </select>
        <label className="inline"><span>с</span><input type="date" value={sp.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} /></label>
        <label className="inline"><span>по</span><input type="date" value={sp.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} /></label>
        <label className="inline check"><input type="checkbox" checked={sp.get('overdue') === '1'} onChange={(e) => set('overdue', e.target.checked ? '1' : '')} /><span>Просрочен SLA</span></label>
        <select aria-label="Сортировка" value={sp.get('sort') ?? 'sla'} onChange={(e) => set('sort', e.target.value)}>
          <option value="sla">По сроку SLA</option><option value="priority">По приоритету</option><option value="new">Сначала новые</option>
        </select>
        {query && <button type="button" className="btn ghost small" onClick={() => setSp(new URLSearchParams())}>Сбросить</button>}
      </form>

      {err && <p className="error" role="alert">{err} <button type="button" className="linkbtn" onClick={load}>Повторить</button></p>}
      {!data ? <Skeleton /> : data.cases.length === 0 ? (
        <div className="empty"><p><b>Нет дел по этим условиям.</b></p><p className="muted">{data.contentAccess ? 'Новые дела появятся здесь после назначения администратором.' : 'Измените фильтры или дождитесь новых обращений.'}</p></div>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th scope="col">Код</th><th scope="col">Категория · регион</th><th scope="col">Статус</th><th scope="col">Приоритет</th><th scope="col">SLA</th><th scope="col">Ответственный</th><th scope="col">Поступило</th></tr></thead>
            <tbody>
              {data.cases.map((r) => (
                <tr key={r.id} className={r.overdue ? 'overdue' : ''}>
                  <td>
                    {data.contentAccess ? <Link to={`/cases/${r.id}`}><b>{r.code}</b></Link> : <b>{r.code}</b>}
                    {r.unread > 0 && <span className="pill teal" title="Новые сообщения заявителя">{r.unread}</span>}
                    {r.files > 0 && <span className="pill" title="Файлы">📎 {r.files}</span>}
                    {preview.get(r.id) && <div className="muted small clip">{preview.get(r.id)}</div>}
                  </td>
                  <td>{LABELS.categories[r.category]}<br /><span className="muted small">{ru.regions[r.region]}</span></td>
                  <td><span className={`st st-${r.status}`}>{LABELS.statuses[r.status]}</span>{r.tags.map((t) => <span key={t} className="pill">{LABELS.tags[t]}</span>)}</td>
                  <td>{LABELS.priorities[r.priority]}</td>
                  <td>{r.first_response_at ? <span className="muted small">реакция есть</span> : <span className={r.overdue ? 'error' : ''}>{r.overdue ? 'просрочен' : 'до'} {fmt(r.sla_due_at)}</span>}</td>
                  <td>
                    {canAssign ? (
                      <select aria-label={`Ответственный для ${r.code}`} value={r.assignee_id ?? ''} onChange={(e) => assign(r.id, e.target.value)}>
                        <option value="">— не назначено —</option>
                        {assignees.map((s) => <option key={s.id} value={s.id}>{s.display_name} ({LABELS.roles[s.role]})</option>)}
                      </select>
                    ) : (r.assignee_name ?? '—')}
                  </td>
                  <td className="small">{fmt(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > data.limit && (
        <nav className="pager" aria-label="Страницы">
          <button type="button" className="btn ghost small" disabled={offset === 0} onClick={() => set('offset', String(Math.max(0, offset - data.limit)))}>Назад</button>
          <span>{offset + 1}–{Math.min(offset + data.limit, data.total)} из {data.total}</span>
          <button type="button" className="btn ghost small" disabled={offset + data.limit >= data.total} onClick={() => { const n = new URLSearchParams(sp); n.set('offset', String(offset + data.limit)); setSp(n); }}>Дальше</button>
        </nav>
      )}
    </>
  );
}
