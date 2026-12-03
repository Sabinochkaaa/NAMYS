import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, ApiError } from '../lib/api';
import { createOrgKey, unlockOrgKey, type OrgKeyRow } from '../lib/crypto';
import { keystore } from './keystore';
import { Mark } from '../components/Logo';

export type Role = 'admin' | 'moderator' | 'lawyer' | 'auditor';
export interface Me { staff: { id: string; name: string; email: string; role: Role } | null; stage: 'password' | 'full' | null; idleMinutes: number; stepUpValid: boolean; permissions: string[] }

function Shell({ title, children, sub }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-box">
        <p className="auth-logo"><Mark size={34} /><b>NAMYS</b><span>рабочее место сотрудника</span></p>
        <h1>{title}</h1>
        {sub && <p className="muted" style={{ marginBottom: 24 }}>{sub}</p>}
        {children}
      </div>
    </main>
  );
}

const errText: Record<string, string> = {
  bad_credentials: 'Неверный e-mail или пароль.',
  locked: 'Слишком много попыток. Вход заблокирован на 15 минут.',
  bad_code: 'Код не подошёл. Проверьте время на телефоне и введите новый код.',
  bad_setup_token: 'Неверный токен настройки. Возьмите актуальный из журнала сервера.',
  invite_invalid: 'Приглашение недействительно или истекло. Попросите администратора создать новое.',
  invalid: 'Проверьте поля: пароль — не короче 12 символов.',
  already_setup: 'Администратор уже создан. Войдите.',
  unauthorized: 'Время входа истекло. Обновите страницу и войдите заново.',
  totp_unreadable: 'Код 2FA не читается: на сервере сменили APP_SECRET. Верните прежнее значение APP_SECRET в Railway или попросите другого администратора сбросить вам 2FA.',
};
const msg = (e: unknown) => errText[(e as ApiError).code] ?? 'Не удалось выполнить запрос. Попробуйте ещё раз.';

export function Setup({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ setupToken: '', name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  return (
    <Shell title="Первичная настройка" sub="Создайте учётную запись администратора. Токен настройки напечатан в журнале сервера при запуске.">
      <form onSubmit={async (e) => {
        e.preventDefault();
        try { await api('/api/v1/staff/setup', { body: f }); onDone(); } catch (ex) { setErr(msg(ex)); }
      }}>
        <label className="field"><span className="lbl">Токен настройки</span><input type="text" value={f.setupToken} onChange={(e) => setF({ ...f, setupToken: e.target.value.trim() })} required autoComplete="off" /></label>
        <label className="field"><span className="lbl">Имя</span><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
        <label className="field"><span className="lbl">E-mail</span><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required autoComplete="username" /></label>
        <label className="field"><span className="lbl">Пароль</span><span className="hint">Не короче 12 символов.</span><input type="password" minLength={12} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="new-password" /></label>
        {err && <p className="error">{err}</p>}
        <button className="btn">Создать администратора</button>
      </form>
    </Shell>
  );
}

export function Login({ onPassword }: { onPassword: (needEnroll: boolean) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  return (
    <Shell title="Вход для сотрудников">
      <form onSubmit={async (e) => {
        e.preventDefault();
        try { const r = await api('/api/v1/staff/login', { body: { email, password } }); onPassword(r.needEnroll); } catch (ex) { setErr(msg(ex)); }
      }}>
        <label className="field"><span className="lbl">E-mail</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
        <label className="field"><span className="lbl">Пароль</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
        {err && <p className="error">{err}</p>}
        <button className="btn">Дальше</button>
      </form>
    </Shell>
  );
}

export function Invite({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const invite = location.hash.slice(1);
  return (
    <Shell title="Приглашение в NAMYS" sub="Задайте пароль. Затем подключите приложение для двухфакторной аутентификации.">
      <form onSubmit={async (e) => {
        e.preventDefault();
        try { await api('/api/v1/staff/invite/accept', { body: { invite, password } }); history.replaceState(null, '', location.pathname.startsWith('/admin') ? '/admin' : '/'); onDone(); } catch (ex) { setErr(msg(ex)); }
      }}>
        <label className="field"><span className="lbl">Новый пароль</span><span className="hint">Не короче 12 символов.</span>
          <input type="password" minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" /></label>
        {err && <p className="error">{err}</p>}
        <button className="btn">Сохранить пароль</button>
      </form>
    </Shell>
  );
}

export function Totp({ enroll, onDone }: { enroll: boolean; onDone: () => void }) {
  const [qr, setQr] = useState('');
  const [secret, setSecret] = useState('');
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!enroll) return;
    api('/api/v1/staff/totp/enroll', { body: {} }).then(async (r) => {
      setSecret(r.secret);
      setQr(await QRCode.toDataURL(r.otpauth, { margin: 1, width: 220 }));
    }).catch((e) => setErr(msg(e)));
  }, [enroll]);
  return (
    <Shell title={enroll ? 'Подключите 2FA' : 'Код подтверждения'}
      sub={enroll ? 'Отсканируйте QR-код в Google Authenticator, Aegis или 2FAS и введите шестизначный код.' : 'Введите шестизначный код из приложения-аутентификатора.'}>
      {enroll && qr && (
        <div style={{ marginBottom: 20 }}>
          <img src={qr} alt="QR-код для приложения-аутентификатора" width={220} height={220} style={{ background: '#fff', borderRadius: 8 }} />
          <p className="small muted" style={{ marginTop: 8, wordBreak: 'break-all' }}>Ключ вручную: {secret}</p>
        </div>
      )}
      <form onSubmit={async (e) => {
        e.preventDefault();
        try { await api('/api/v1/staff/totp/verify', { body: { token } }); onDone(); } catch (ex) { setErr(msg(ex)); }
      }}>
        <label className="field"><span className="lbl">Код</span>
          <input type="text" inputMode="numeric" pattern="\d{6}" maxLength={6} value={token} onChange={(e) => setToken(e.target.value.replace(/\D/g, ''))} required autoComplete="one-time-code" autoFocus /></label>
        {err && <p className="error">{err}</p>}
        <button className="btn">Подтвердить</button>
      </form>
    </Shell>
  );
}

export function KeySetup({ onDone }: { onDone: () => void }) {
  const [p1, setP1] = useState({ a: '', b: '' });
  const [p2, setP2] = useState({ a: '', b: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <Shell title="Ключи шифрования"
      sub="Создайте два пароля и передайте их сотрудникам по защищённому каналу. Первый открывает тексты обращений и файлы — модераторам и юристам. Второй — отдельный ключевой домен для контактов конфиденциального режима, только юристам. Пароли не хранятся на сервере: утрата пароля означает утрату доступа к данным (ADR-0003).">
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (p1.a.length < 16 || p2.a.length < 16) return setErr('Каждый пароль — не короче 16 символов. Удобно взять 4–5 случайных слов.');
        if (p1.a !== p1.b || p2.a !== p2.b) return setErr('Пароли не совпадают с подтверждением.');
        if (p1.a === p2.a) return setErr('Пароли ключей должны быть разными.');
        setBusy(true);
        try {
          const keys = [await createOrgKey('reports', p1.a), await createOrgKey('contacts', p2.a)];
          await api('/api/v1/staff/keys', { body: keys });
          onDone();
        } catch (ex) { setErr(msg(ex)); } finally { setBusy(false); }
      }}>
        <fieldset className="fs"><legend>Ключ обращений</legend>
          <label className="field"><span className="lbl">Пароль</span><input type="password" value={p1.a} onChange={(e) => setP1({ ...p1, a: e.target.value })} autoComplete="new-password" required /></label>
          <label className="field"><span className="lbl">Ещё раз</span><input type="password" value={p1.b} onChange={(e) => setP1({ ...p1, b: e.target.value })} autoComplete="new-password" required /></label>
        </fieldset>
        <fieldset className="fs"><legend>Ключ контактов</legend>
          <label className="field"><span className="lbl">Пароль</span><input type="password" value={p2.a} onChange={(e) => setP2({ ...p2, a: e.target.value })} autoComplete="new-password" required /></label>
          <label className="field"><span className="lbl">Ещё раз</span><input type="password" value={p2.b} onChange={(e) => setP2({ ...p2, b: e.target.value })} autoComplete="new-password" required /></label>
        </fieldset>
        {err && <p className="error">{err}</p>}
        <button className="btn" disabled={busy}>{busy ? 'Создаём ключи…' : 'Создать ключи'}</button>
      </form>
    </Shell>
  );
}

export function Unlock({ me, onDone }: { me: Me; onDone: () => void }) {
  const [rows, setRows] = useState<OrgKeyRow[]>([]);
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { api('/api/v1/staff/keys').then((r) => setRows(r.keys)); }, []);
  const contactsRow = rows.find((r) => r.purpose === 'contacts');
  return (
    <Shell title="Откройте ключ" sub="Пароль ключа нужен, чтобы расшифровать обращения в этом браузере. Он не отправляется на сервер.">
      <form onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr('');
        const rep = rows.find((r) => r.purpose === 'reports');
        const k = rep && (await unlockOrgKey(rep, p1));
        if (!k) { setBusy(false); return setErr('Пароль ключа обращений не подошёл.'); }
        keystore.reports = k;
        if (contactsRow && p2) {
          const c = await unlockOrgKey(contactsRow, p2);
          if (!c) { setBusy(false); return setErr('Пароль ключа контактов не подошёл.'); }
          keystore.contacts = c;
        }
        setP1(''); setP2('');
        onDone();
      }}>
        <label className="field"><span className="lbl">Пароль ключа обращений</span>
          <input type="password" value={p1} onChange={(e) => setP1(e.target.value)} required autoComplete="off" autoFocus /></label>
        {contactsRow && me.staff?.role === 'lawyer' && (
          <label className="field"><span className="lbl">Пароль ключа контактов</span><span className="hint">Можно оставить пустым, если сейчас контакты не нужны.</span>
            <input type="password" value={p2} onChange={(e) => setP2(e.target.value)} autoComplete="off" /></label>
        )}
        {err && <p className="error">{err}</p>}
        <button className="btn" disabled={busy || !rows.length}>{busy ? 'Открываем…' : 'Открыть'}</button>
      </form>
    </Shell>
  );
}
