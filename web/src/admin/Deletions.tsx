import { useEffect, useState } from 'react';
import { api, errMsg, fmt, LABELS } from './shared';
import { toast, Skeleton } from './toast';

interface D { id: string; report_id: string | null; report_code: string | null; source: string; state: string; refuse_code: string | null; created_at: string; decided_at: string | null; on_hold: boolean }

/** Запросы на удаление и законное удержание (ТЗ v2.0, п. 3, 10.1 — Retention) */
export default function Deletions() {
  const [list, setList] = useState<D[] | null>(null);
  const [refuse, setRefuse] = useState<Record<string, string>>({});
  const load = () => api('/deletions').then((r) => setList(r.requests)).catch((e) => toast(errMsg(e), true));
  useEffect(() => { load(); }, []);
  async function decide(d: D, decision: 'complete' | 'refuse') {
    if (decision === 'complete' && !confirm(`Удалить дело ${d.report_code} безвозвратно? Тексты, файлы, переписка и контакты будут удалены. Журнал сохранится без содержимого.`)) return;
    try { await api(`/deletions/${d.id}/decide`, { body: { decision, refuseCode: decision === 'refuse' ? (refuse[d.id] ?? 'legal_hold') : undefined } }); toast(decision === 'complete' ? 'Удаление исполнено' : 'Отказ зафиксирован'); load(); }
    catch (e) { toast(errMsg(e), true); }
  }
  if (!list) return <Skeleton />;
  return (
    <>
      <header className="adm-head"><h1>Удаление и хранение</h1><p className="muted">Запросы заявителей и удаления по сроку хранения. Дела под legal hold удалить нельзя. Решение требует кода 2FA.</p></header>
      {list.length === 0 ? <div className="empty"><p>Запросов нет.</p></div> : (
        <table className="tbl">
          <thead><tr><th>Дело</th><th>Источник</th><th>Поступил</th><th>Состояние</th><th>Решение</th></tr></thead>
          <tbody>{list.map((d) => (
            <tr key={d.id}>
              <td><b>{d.report_code ?? '—'}</b>{d.on_hold && <span className="pill warn">legal hold</span>}</td>
              <td>{({ reporter: 'Заявитель', staff: 'Сотрудник', retention: 'Срок хранения' } as Record<string, string>)[d.source]}</td>
              <td className="small">{fmt(d.created_at)}</td>
              <td>{({ pending: 'Ожидает', completed: 'Исполнено', refused: `Отказ: ${LABELS.refuse[d.refuse_code ?? ''] ?? ''}` } as Record<string, string>)[d.state]}</td>
              <td>{d.state === 'pending' && (
                <div className="row-actions">
                  <button type="button" className="btn small" disabled={d.on_hold} onClick={() => decide(d, 'complete')}>Удалить</button>
                  <select aria-label="Основание отказа" value={refuse[d.id] ?? 'legal_hold'} onChange={(e) => setRefuse({ ...refuse, [d.id]: e.target.value })}>
                    {Object.entries(LABELS.refuse).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  <button type="button" className="btn ghost small" onClick={() => decide(d, 'refuse')}>Отказать</button>
                </div>
              )}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </>
  );
}
