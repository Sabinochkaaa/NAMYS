import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, errMsg, fmt, LABELS } from './shared';
import { toast, Skeleton } from './toast';
import { keystore } from './keystore';
import { rewrapOrgKey, unlockOrgKey, type OrgKeyRow } from '../lib/crypto';
import type { Me } from './AdminAuth';
import { ru } from '../i18n/ru';

export default function Settings({ me }: { me: Me }) {
  const { tab } = useParams();
  if (tab === 'staff') return <Staff me={me} />;
  if (tab === 'reference') return <Reference me={me} />;
  if (tab === 'audit') return <Audit />;
  if (tab === 'keys') return <Keys me={me} />;
  return <Stats />;
}

function Stats() {
  const [s, setS] = useState<any>(null);
  useEffect(() => { api('/stats').then(setS).catch((e) => toast(errMsg(e), true)); }, []);
  if (!s) return <Skeleton />;
  const max = Math.max(1, ...s.weekly.map((w: { n: number }) => w.n));
  return (
    <>
      <header className="adm-head"><h1>Статистика и SLA</h1><p className="muted">Внутренняя статистика очереди. Публикуется только после правовой оценки (этап 3).</p></header>
      <div className="kpis">
        <div><b>{s.total}</b><span>всего дел</span></div>
        <div className={s.overdue ? 'warn' : ''}><b>{s.overdue}</b><span>просрочена первая реакция</span></div>
        <div><b>{s.unassigned}</b><span>не назначено</span></div>
        <div><b>{s.first_h ?? '—'}</b><span>часов до первой реакции (в среднем)</span></div>
        <div><b>{s.pendingApprovals.reduce((a: number, x: { n: number }) => a + x.n, 0)}</b><span>ожидают согласования</span></div>
        <div><b>{s.pendingDeletions}</b><span>запросов на удаление</span></div>
      </div>
      <div className="grid2">
        <section><h2 className="h2">По статусам</h2><Bars rows={s.byStatus} label={(k) => LABELS.statuses[k]} /></section>
        <section><h2 className="h2">По категориям</h2><Bars rows={s.byCategory} label={(k) => LABELS.categories[k]} /></section>
        <section><h2 className="h2">По регионам</h2><Bars rows={s.byRegion} label={(k) => ru.regions[k]} /></section>
        <section><h2 className="h2">Поступления по неделям</h2>
          <div className="weeks" role="img" aria-label="Поступления за 12 недель">{s.weekly.map((w: { week: string; n: number }) => <span key={w.week} title={`${w.week}: ${w.n}`} style={{ height: `${(w.n / max) * 100}%` }} />)}</div>
        </section>
      </div>
    </>
  );
}
function Bars({ rows, label }: { rows: { key: string; n: number }[]; label: (k: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return <ul className="bars">{rows.map((r) => <li key={r.key}><span>{label(r.key) ?? r.key}</span><span className="bar" aria-hidden="true"><i style={{ width: `${(r.n / max) * 100}%` }} /></span><b>{r.n}</b></li>)}</ul>;
}

function Staff({ me }: { me: Me }) {
  const [list, setList] = useState<{ id: string; display_name: string; role: string; email?: string; is_active: boolean; totp_enabled: boolean; invited: boolean; created_at: string }[] | null>(null);
  const [f, setF] = useState({ email: '', name: '', role: 'moderator' });
  const [invite, setInvite] = useState('');
  const load = () => api('/staff').then((r) => setList(r.staff));
  useEffect(() => { load(); }, []);
  const upd = async (id: string, body: object, ok: string) => { try { await api(`/staff/${id}`, { body }); toast(ok); load(); } catch (e) { toast(errMsg(e), true); } };
  if (!list) return <Skeleton />;
  return (
    <>
      <header className="adm-head"><h1>Сотрудники</h1><p className="muted">Только индивидуальные учётные записи. Смена роли снимает назначения и требует кода 2FA. Администратор не получает доступ к содержимому дел.</p></header>
      <table className="tbl">
        <thead><tr><th>Имя</th><th>E-mail</th><th>Роль</th><th>2FA</th><th>Состояние</th><th /></tr></thead>
        <tbody>{list.map((u) => (
          <tr key={u.id}>
            <td>{u.display_name}</td><td className="small">{u.email}</td>
            <td>{u.id === me.staff!.id ? LABELS.roles[u.role] : (
              <select aria-label={`Роль: ${u.display_name}`} value={u.role} onChange={(e) => upd(u.id, { role: e.target.value }, 'Роль изменена')}>
                {Object.entries(LABELS.roles).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>)}</td>
            <td>{u.totp_enabled ? 'включена' : u.invited ? 'приглашён' : 'нет'}</td>
            <td>{u.is_active ? 'активен' : 'отключён'}</td>
            <td>{u.id !== me.staff!.id && (
              <div className="row-actions">
                <button type="button" className="btn ghost small" onClick={() => upd(u.id, { isActive: !u.is_active }, u.is_active ? 'Отключён' : 'Включён')}>{u.is_active ? 'Отключить' : 'Включить'}</button>
                {u.totp_enabled && <button type="button" className="btn ghost small" onClick={() => upd(u.id, { resetTotp: true }, '2FA сброшена')}>Сбросить 2FA</button>}
              </div>)}</td>
          </tr>
        ))}</tbody>
      </table>
      <form className="panel-form" onSubmit={async (e) => {
        e.preventDefault();
        try { const r = await api('/staff', { body: f }); setInvite(r.inviteUrl); setF({ email: '', name: '', role: 'moderator' }); toast('Приглашение создано'); load(); }
        catch (ex) { toast(errMsg(ex), true); }
      }}>
        <h3>Пригласить сотрудника</h3>
        <div className="row3">
          <label className="field"><span className="lbl">Имя</span><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
          <label className="field"><span className="lbl">E-mail</span><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
          <label className="field"><span className="lbl">Роль</span><select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.entries(LABELS.roles).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        <button className="btn small">Создать приглашение (72 часа)</button>
        {invite && <p className="notice info small">Передайте ссылку лично или по защищённому каналу: <code>{invite}</code></p>}
      </form>
    </>
  );
}

function Reference({ me }: { me: Me }) {
  const [items, setItems] = useState<{ kind: string; key: string; label_ru: string; label_kk: string; active: boolean; version: number }[] | null>(null);
  const [tpls, setTpls] = useState<{ id: string; title: string; body_ru: string; body_kk: string }[]>([]);
  const [tf, setTf] = useState({ title: '', bodyRu: '', bodyKk: '' });
  const [nf, setNf] = useState({ kind: 'sphere', key: '', labelRu: '', labelKk: '' });
  const canRef = me.permissions.includes('reference.manage');
  const canTpl = me.permissions.includes('templates.manage');
  const load = () => { api('/reference').then((r) => setItems(r.items)); api('/templates').then((r) => setTpls(r.templates)); };
  useEffect(() => { load(); }, []);
  const save = async (b: object) => { try { await api('/reference', { body: b }); toast('Сохранено, версия увеличена'); load(); } catch (e) { toast(errMsg(e), true); } };
  if (!items) return <Skeleton />;
  const kinds: Record<string, string> = { category: 'Категории', sphere: 'Сферы', region: 'Регионы', reject_reason: 'Причины отклонения', close_reason: 'Причины закрытия', channel: 'Каналы передачи' };
  return (
    <>
      <header className="adm-head"><h1>Справочники и шаблоны</h1><p className="muted">Каждое изменение увеличивает версию элемента и записывается в журнал. Ключи категорий и регионов фиксированы.</p></header>
      {Object.entries(kinds).map(([kind, title]) => (
        <details key={kind} className="ref-group">
          <summary>{title} ({items.filter((i) => i.kind === kind).length})</summary>
          <table className="tbl"><thead><tr><th>Ключ</th><th>RU</th><th>KZ</th><th>Активен</th><th>Версия</th></tr></thead>
            <tbody>{items.filter((i) => i.kind === kind).map((i) => <RefRow key={i.key} i={i} disabled={!canRef} onSave={save} />)}</tbody></table>
        </details>
      ))}
      {canRef && (
        <form className="panel-form" onSubmit={(e) => { e.preventDefault(); save({ ...nf, active: true }); setNf({ ...nf, key: '', labelRu: '', labelKk: '' }); }}>
          <h3>Добавить элемент</h3>
          <div className="row3">
            <label className="field"><span className="lbl">Справочник</span><select value={nf.kind} onChange={(e) => setNf({ ...nf, kind: e.target.value })}>{['sphere', 'reject_reason', 'close_reason', 'channel'].map((k) => <option key={k} value={k}>{kinds[k]}</option>)}</select></label>
            <label className="field"><span className="lbl">Ключ (латиница)</span><input type="text" pattern="[a-z_]{2,40}" value={nf.key} onChange={(e) => setNf({ ...nf, key: e.target.value })} required /></label>
            <span />
            <label className="field"><span className="lbl">Подпись RU</span><input type="text" value={nf.labelRu} onChange={(e) => setNf({ ...nf, labelRu: e.target.value })} required /></label>
            <label className="field"><span className="lbl">Подпись KZ</span><input type="text" value={nf.labelKk} onChange={(e) => setNf({ ...nf, labelKk: e.target.value })} required /></label>
          </div>
          <button className="btn small">Добавить</button>
        </form>
      )}
      <h2 className="h2">Шаблоны ответов KZ/RU</h2>
      <ul className="cards">{tpls.map((tp) => (
        <li key={tp.id} className="card"><header><b>{tp.title}</b></header><p className="small"><b>RU:</b> {tp.body_ru}</p><p className="small"><b>KZ:</b> {tp.body_kk}</p>
          {canTpl && <button type="button" className="btn ghost small" onClick={async () => { if (confirm('Удалить шаблон?')) { await api(`/templates/${tp.id}`, { method: 'DELETE' }); load(); } }}>Удалить</button>}</li>
      ))}</ul>
      {canTpl && (
        <form className="panel-form" onSubmit={async (e) => { e.preventDefault(); try { await api('/templates', { body: tf }); setTf({ title: '', bodyRu: '', bodyKk: '' }); toast('Шаблон сохранён'); load(); } catch (ex) { toast(errMsg(ex), true); } }}>
          <h3>Новый шаблон</h3>
          <label className="field"><span className="lbl">Название</span><input type="text" value={tf.title} onChange={(e) => setTf({ ...tf, title: e.target.value })} required /></label>
          <label className="field"><span className="lbl">Текст RU</span><textarea rows={3} value={tf.bodyRu} onChange={(e) => setTf({ ...tf, bodyRu: e.target.value })} required /></label>
          <label className="field"><span className="lbl">Текст KZ</span><textarea rows={3} value={tf.bodyKk} onChange={(e) => setTf({ ...tf, bodyKk: e.target.value })} required /></label>
          <button className="btn small">Сохранить шаблон</button>
        </form>
      )}
    </>
  );
}
function RefRow({ i, disabled, onSave }: { i: { kind: string; key: string; label_ru: string; label_kk: string; active: boolean; version: number }; disabled: boolean; onSave: (b: object) => void }) {
  const [r, setR] = useState({ ru: i.label_ru, kk: i.label_kk });
  const dirty = r.ru !== i.label_ru || r.kk !== i.label_kk;
  return (
    <tr>
      <td><code>{i.key}</code></td>
      <td><input type="text" aria-label="RU" value={r.ru} disabled={disabled} onChange={(e) => setR({ ...r, ru: e.target.value })} /></td>
      <td><input type="text" aria-label="KZ" value={r.kk} disabled={disabled} onChange={(e) => setR({ ...r, kk: e.target.value })} /></td>
      <td><input type="checkbox" aria-label="Активен" checked={i.active} disabled={disabled} onChange={(e) => onSave({ kind: i.kind, key: i.key, labelRu: r.ru, labelKk: r.kk, active: e.target.checked })} /></td>
      <td>{i.version}{dirty && !disabled && <button type="button" className="btn small" style={{ marginLeft: 8 }} onClick={() => onSave({ kind: i.kind, key: i.key, labelRu: r.ru, labelKk: r.kk, active: i.active })}>Сохранить</button>}</td>
    </tr>
  );
}

function Audit() {
  const [d, setD] = useState<{ intact: boolean; total: number; entries: { id: number; staff_name: string; action: string; report_id: string | null; details: object; hash: string; created_at: string }[] } | null>(null);
  useEffect(() => { api('/audit').then(setD).catch((e) => toast(errMsg(e), true)); }, []);
  if (!d) return <Skeleton />;
  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(d.entries, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `namys-audit-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <>
      <header className="adm-head"><h1>Журнал действий</h1>
        <p className={d.intact ? 'ok' : 'error'} role="status"><b>{d.intact ? 'Цепочка хешей цела' : 'ЦЕПОЧКА НАРУШЕНА — сообщите ответственному за безопасность'}</b> · записей: {d.total}. Записи нельзя изменить или удалить (триггеры БД). В журнале нет содержимого обращений, IP и секретов.</p>
        <button type="button" className="btn ghost small" onClick={exportJson}>Экспорт последних 500 записей (JSON)</button>
      </header>
      <table className="tbl">
        <thead><tr><th>#</th><th>Когда</th><th>Кто</th><th>Действие</th><th>Подробности</th></tr></thead>
        <tbody>{d.entries.map((e) => <tr key={e.id}><td>{e.id}</td><td className="small">{fmt(e.created_at)}</td><td>{e.staff_name}</td><td>{LABELS.actions[e.action] ?? e.action}</td><td className="small mono">{Object.keys(e.details).length ? JSON.stringify(e.details) : ''}{e.report_id ? ` дело ${e.report_id.slice(0, 8)}` : ''}</td></tr>)}</tbody>
      </table>
    </>
  );
}

function Keys({ me }: { me: Me }) {
  const [rows, setRows] = useState<OrgKeyRow[]>([]);
  const [pass, setPass] = useState({ purpose: 'reports', old: '', a: '', b: '' });
  useEffect(() => { api('/keys').then((r) => setRows(r.keys)); }, []);
  return (
    <>
      <header className="adm-head"><h1>Ключи шифрования</h1>
        <p className="muted">Ключ обращений: {keystore.reports ? 'открыт в этой вкладке' : 'закрыт'}. {me.staff?.role === 'lawyer' && <>Ключ контактов: {keystore.contacts ? 'открыт' : 'закрыт'}.</>} Пароли не хранятся на сервере.</p></header>
      {me.staff?.role === 'lawyer' && !keystore.contacts && rows.some((r) => r.purpose === 'contacts') && (
        <form className="panel-form" onSubmit={async (e) => {
          e.preventDefault();
          const k = await unlockOrgKey(rows.find((r) => r.purpose === 'contacts')!, pass.old);
          if (!k) return toast('Пароль не подошёл', true);
          keystore.contacts = k; setPass({ ...pass, old: '' }); toast('Ключ контактов открыт');
        }}>
          <h3>Открыть ключ контактов</h3>
          <label className="field"><span className="lbl">Пароль ключа контактов</span><input type="password" value={pass.old} onChange={(e) => setPass({ ...pass, old: e.target.value })} autoComplete="off" /></label>
          <button className="btn small">Открыть</button>
        </form>
      )}
      <form className="panel-form" onSubmit={async (e) => {
        e.preventDefault();
        const key = pass.purpose === 'reports' ? keystore.reports : keystore.contacts;
        if (!key) return toast('Сначала откройте этот ключ', true);
        if (pass.a.length < 16 || pass.a !== pass.b) return toast('Новый пароль — от 16 символов и должен совпасть с подтверждением', true);
        try { await api('/keys/rewrap', { body: await rewrapOrgKey(key, pass.purpose as 'reports' | 'contacts', pass.a) }); setPass({ purpose: pass.purpose, old: '', a: '', b: '' }); toast('Пароль ключа изменён — сообщите его коллегам по защищённому каналу'); }
        catch (ex) { toast(errMsg(ex), true); }
      }}>
        <h3>Сменить пароль ключа</h3>
        <p className="small muted">Пара ключей не меняется — перешифровывается только обёртка. Ротация самой пары с перешифрованием данных — процедура из docs/SECURITY.md.</p>
        <label className="field"><span className="lbl">Ключ</span><select value={pass.purpose} onChange={(e) => setPass({ ...pass, purpose: e.target.value })}><option value="reports">Обращения</option>{me.staff?.role === 'lawyer' && <option value="contacts">Контакты</option>}</select></label>
        <label className="field"><span className="lbl">Новый пароль</span><input type="password" value={pass.a} onChange={(e) => setPass({ ...pass, a: e.target.value })} autoComplete="new-password" /></label>
        <label className="field"><span className="lbl">Ещё раз</span><input type="password" value={pass.b} onChange={(e) => setPass({ ...pass, b: e.target.value })} autoComplete="new-password" /></label>
        <button className="btn small">Сменить (нужен код 2FA)</button>
      </form>
    </>
  );
}
