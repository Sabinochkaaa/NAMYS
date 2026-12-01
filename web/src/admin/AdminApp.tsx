import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import { api, setExpiredHandler, StepUpModal, LABELS } from './shared';
import { Invite, KeySetup, Login, Setup, Totp, Unlock, type Me } from './AdminAuth';
import { keystore, wipeKeys } from './keystore';
import { Toasts } from './toast';
import { Mark } from '../components/Logo';

const Queue = lazy(() => import('./Queue'));
const CaseCard = lazy(() => import('./CaseCard'));
const Approvals = lazy(() => import('./Approvals'));
const Deletions = lazy(() => import('./Deletions'));
const Settings = lazy(() => import('./Settings'));

/*
 * Рабочее место сотрудника (ТЗ v2.0, п. 6, 11.5). Отдельная точка входа и, в production, отдельный origin.
 * Ключи расшифровки — только в памяти вкладки; простой дольше idle-таймаута завершает сессию и стирает ключи.
 */
const BASE = location.pathname.startsWith('/admin') ? '/admin' : '';

type Phase = 'loading' | 'setup' | 'invite' | 'login' | 'totp' | 'enroll' | 'keys' | 'unlock' | 'ready' | 'expired';

export default function AdminApp() {
  const [me, setMe] = useState<Me | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [sepOrigin, setSepOrigin] = useState(true);
  const [env, setEnv] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [m, b] = await Promise.all([api<Me>('/me'), api('/bootstrap')]);
      setMe(m);
      setSepOrigin(b.separateOrigin);
      setEnv(b.env);
      if (b.needsSetup) return setPhase('setup');
      if (location.hash.length > 10 && location.pathname.endsWith('/invite')) return setPhase('invite');
      if (!m.staff) return setPhase('login');
      if (m.stage === 'password') return setPhase('totp');
      if (b.needsKeys && m.staff.role === 'admin') return setPhase('keys');
      if ((m.staff.role === 'moderator' || m.staff.role === 'lawyer') && !keystore.reports) return setPhase('unlock');
      setPhase('ready');
    } catch {
      setPhase('login');
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => setExpiredHandler(() => { wipeKeys(); setPhase((p) => (p === 'ready' || p === 'unlock' ? 'expired' : p)); }), []);

  // простой: по умолчанию 15 минут (ТЗ v2.0, п. 15) — выходим и стираем ключи из памяти
  useEffect(() => {
    if (phase !== 'ready' || !me) return;
    let timer = 0;
    const reset = () => { clearTimeout(timer); timer = window.setTimeout(() => { logout(true); }, me.idleMinutes * 60_000); };
    const evs = ['pointerdown', 'keydown', 'scroll'];
    evs.forEach((e) => addEventListener(e, reset, { passive: true }));
    reset();
    return () => { clearTimeout(timer); evs.forEach((e) => removeEventListener(e, reset)); };
  }, [phase, me]); // eslint-disable-line react-hooks/exhaustive-deps

  async function logout(idle = false) {
    wipeKeys();
    await api('/logout', { body: {} }).catch(() => {});
    setMe(null);
    setPhase(idle ? 'expired' : 'login');
  }

  if (phase === 'loading') return <div className="auth"><p>Загрузка…</p></div>;
  if (phase === 'setup') return <Setup onDone={refresh} />;
  if (phase === 'invite') return <Invite onDone={() => setPhase('enroll')} />;
  if (phase === 'login' || phase === 'expired') {
    return <>{phase === 'expired' && <div className="expired-note" role="alert">Сессия завершена из-за бездействия. Ключи стёрты из памяти. Войдите снова.</div>}
      <Login onPassword={(enroll) => setPhase(enroll ? 'enroll' : 'totp')} /></>;
  }
  if (phase === 'totp' || phase === 'enroll') return <Totp enroll={phase === 'enroll'} onDone={refresh} />;
  if (phase === 'keys') return <KeySetup onDone={refresh} />;
  if (phase === 'unlock') return <Unlock me={me!} onDone={() => setPhase('ready')} />;

  const role = me!.staff!.role;
  const can = (p: string) => me!.permissions.includes(p);
  return (
    <BrowserRouter basename={BASE}>
      <div className="adm">
        <aside className="adm-side" aria-label="Разделы">
          <p className="adm-logo"><Mark size={30} /><b>NAMYS</b></p>
          <nav>
            <NavLink to="/" end>Очередь</NavLink>
            <NavLink to="/approvals">Согласования</NavLink>
            {can('deletion.decide') && <NavLink to="/deletions">Удаление и хранение</NavLink>}
            <NavLink to="/settings/stats">Статистика и SLA</NavLink>
            {can('audit.read') && <NavLink to="/settings/audit">Журнал</NavLink>}
            {can('staff.manage') && <NavLink to="/settings/staff">Сотрудники</NavLink>}
            {(can('reference.manage') || can('templates.manage')) && <NavLink to="/settings/reference">Справочники и шаблоны</NavLink>}
            {(role === 'moderator' || role === 'lawyer') && <NavLink to="/settings/keys">Ключи</NavLink>}
            <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">OpenAPI</a>
          </nav>
          <div className="adm-me">
            <b>{me!.staff!.name}</b>
            <span>{LABELS.roles[role]}</span>
            <button type="button" className="btn ghost small" onClick={() => logout()}>Выйти</button>
          </div>
        </aside>
        <main className="adm-main" id="main">
          {env !== 'production' && <div className="adm-env" role="note">Окружение: {env}. Только синтетические данные.{!sepOrigin && ' Админка не вынесена на отдельный origin (ADMIN_HOST) — допустимо только для пилота.'}</div>}
          <Suspense fallback={<p className="muted">Загрузка…</p>}>
            <Routes>
              <Route index element={<Queue me={me!} />} />
              <Route path="cases/:id" element={<CaseCard me={me!} />} />
              <Route path="approvals" element={<Approvals me={me!} />} />
              <Route path="deletions" element={<Deletions />} />
              <Route path="settings/:tab" element={<Settings me={me!} />} />
              <Route path="*" element={<Queue me={me!} />} />
            </Routes>
          </Suspense>
        </main>
      </div>
      <StepUpModal />
      <Toasts />
    </BrowserRouter>
  );
}
