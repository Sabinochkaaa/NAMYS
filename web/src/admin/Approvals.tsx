import { useEffect, useState } from 'react';
import { api, errMsg, fmt, LABELS } from './shared';
import { toast, Skeleton } from './toast';
import { keystore } from './keystore';
import { decryptFile } from '../lib/crypto';
import type { Me } from './AdminAuth';

interface Ap {
  id: string; kind: string; state: string; reason_code: string; created_at: string; decided_at: string | null; valid_until: string | null;
  report_id: string | null; object_id: string | null; report_code: string | null; requested_name: string; mine: boolean;
  recipient: string | null; channel: string | null; package_sha256: string | null; manifest: { files: { sha256: string }[] } | null; leak_check: boolean | null;
}

/** Согласования — принцип двух лиц (ТЗ v2.0, п. 3): передача пакета и доступ к контактам одобряет другой сотрудник после step-up */
export default function Approvals({ me }: { me: Me }) {
  const [list, setList] = useState<Ap[] | null>(null);
  const [verify, setVerify] = useState<Record<string, string>>({});
  const load = () => api('/approvals').then((r) => setList(r.approvals)).catch((e) => toast(errMsg(e), true));
  useEffect(() => { load(); }, []);

  async function decide(a: Ap, decision: 'approve' | 'reject') {
    if (decision === 'approve' && a.kind === 'transfer' && me.staff?.role === 'lawyer' && verify[a.id] !== 'ok') {
      if (!confirm('Вы не открывали пакет для проверки. Одобрить только по манифесту и хешу?')) return;
    }
    try { await api(`/approvals/${a.id}/decide`, { body: { decision } }); toast(decision === 'approve' ? 'Одобрено' : 'Отклонено'); load(); }
    catch (e) { toast(errMsg(e), true); }
  }

  async function openPackage(a: Ap) {
    if (!keystore.reports) return toast('Нужен открытый ключ обращений', true);
    try {
      const res = await fetch(`/api/v1/staff/transfers/${a.object_id}/package`, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error('not_found');
      const pdf = new Uint8Array(await decryptFile(await res.arrayBuffer(), res.headers.get('x-key-sealed')!, res.headers.get('x-iv')!, keystore.reports));
      const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', pdf as BufferSource))].map((b) => b.toString(16).padStart(2, '0')).join('');
      setVerify((v) => ({ ...v, [a.id]: digest === a.package_sha256 ? 'ok' : 'mismatch' }));
      const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url; link.download = `NAMYS-${a.report_code}-package.pdf`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { toast(errMsg(e), true); }
  }

  if (!list) return <Skeleton />;
  const pending = list.filter((a) => a.state === 'pending' && !a.mine);
  const mine = list.filter((a) => a.mine);
  return (
    <>
      <header className="adm-head"><h1>Согласования</h1><p className="muted">Одобрять можно только чужие запросы. Каждое решение требует кода 2FA и записывается в журнал.</p></header>
      <h2 className="h2">Ожидают вашего решения ({pending.length})</h2>
      {pending.length === 0 ? <div className="empty"><p>Нет запросов, ожидающих решения.</p></div> : (
        <ul className="cards">
          {pending.map((a) => (
            <li key={a.id} className="card">
              <header><b>{LABELS.approvals[a.kind]}</b> · дело {a.report_code} · запросил {a.requested_name}, {fmt(a.created_at)}</header>
              {a.kind === 'transfer' ? (
                <dl className="kv small">
                  <dt>Адресат</dt><dd>{a.recipient}</dd><dt>Канал</dt><dd>{a.channel}</dd>
                  <dt>Файлов</dt><dd>{a.manifest?.files.length ?? 0}</dd>
                  <dt>Проверка утечки</dt><dd>{a.leak_check ? 'подтверждена подготовившим' : 'нет'}</dd>
                  <dt>SHA-256 пакета</dt><dd><code>{a.package_sha256}</code></dd>
                </dl>
              ) : <p className="small">Цель: {LABELS.vault[a.reason_code] ?? a.reason_code}. Доступ будет действовать 30 минут только для запросившего.</p>}
              {a.kind === 'transfer' && me.staff?.role === 'lawyer' && (
                <p><button type="button" className="btn ghost small" onClick={() => openPackage(a)}>Скачать и проверить пакет</button>
                  {verify[a.id] === 'ok' && <span className="ok small"> Хеш совпадает</span>}
                  {verify[a.id] === 'mismatch' && <span className="error small"> Хеш НЕ совпадает — отклоните</span>}</p>
              )}
              <div className="row-actions">
                <button type="button" className="btn ghost small" onClick={() => decide(a, 'reject')}>Отклонить</button>
                <button type="button" className="btn small" onClick={() => decide(a, 'approve')}>Одобрить</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <h2 className="h2">Мои запросы</h2>
      {mine.length === 0 ? <p className="muted">Вы ещё не отправляли запросов.</p> : (
        <table className="tbl"><thead><tr><th>Тип</th><th>Дело</th><th>Состояние</th><th>Создан</th></tr></thead>
          <tbody>{mine.map((a) => <tr key={a.id}><td>{LABELS.approvals[a.kind]}</td><td>{a.report_code}</td><td>{LABELS.approvalState[a.state]}{a.valid_until ? ` до ${fmt(a.valid_until)}` : ''}</td><td className="small">{fmt(a.created_at)}</td></tr>)}</tbody></table>
      )}
    </>
  );
}
