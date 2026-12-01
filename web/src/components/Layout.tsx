import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { LANGS, useI18n } from '../i18n';
import { useConfig } from '../config';
import { isTelegram } from '../lib/telegram';
import { quickExit } from '../lib/memory';
import { Logo } from './Logo';

export function Header() {
  const { t, lang, setLang } = useI18n();
  return (
    <header className="header">
      <div className="wrap">
        <Link to="/" className="logo">
          <Logo />
          <span className="line">{t.brandLine}</span>
        </Link>
        <nav className="nav" aria-label={t.nav.menu}>
          <NavLink to="/report" className="nav-link">{t.nav.report}</NavLink>
          <NavLink to="/status" className="nav-link">{t.nav.status}</NavLink>
          <NavLink to="/stats" className="nav-link">{t.nav.stats}</NavLink>
          <NavLink to="/relief" className="nav-link">{t.nav.relief}</NavLink>
          <NavLink to="/limits" className="nav-link nav-extra">{t.nav.privacy}</NavLink>
        </nav>
        <div className="langs" role="group" aria-label={t.langSwitch}>
          {LANGS.map((l) => (
            <button key={l.code} type="button" lang={l.code} aria-pressed={lang === l.code} title={l.name} onClick={() => setLang(l.code)}>{l.short}</button>
          ))}
        </div>
        <div className="exit-wrap">
          <button type="button" className="exit" onClick={quickExit} aria-describedby="exit-tip">{t.quickExit}</button>
          <span className="exit-tip" id="exit-tip" role="tooltip">{t.quickExitHint}</span>
        </div>
      </div>
    </header>
  );
}

function MobileBar() {
  const { t } = useI18n();
  const path = useLocation().pathname;
  if (path.startsWith('/report') || path.startsWith('/relief')) return null;
  return (
    <nav className="mbar" aria-label={t.nav.menu}>
      <NavLink to="/status">{t.nav.status}</NavLink>
      <NavLink to="/stats">{t.nav.stats}</NavLink>
      <Link to="/report" className="cta">{t.nav.report}</Link>
    </nav>
  );
}

export function Footer() {
  const { t } = useI18n();
  const cfg = useConfig();
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="links">
          <Link to="/privacy">{t.footer.privacy}</Link>
          <Link to="/rules">{t.footer.rules}</Link>
          <Link to="/limits">{t.footer.limits}</Link>
          <Link to="/help">{t.footer.help}</Link>
          <Link to="/relief">{t.footer.relief}</Link>
          {!isTelegram() && <a href="/admin">{t.footer.staff}</a>}
        </div>
        <p>{t.footer.legal}</p>
        {cfg && cfg.env !== 'production' && <p>{t.footer.version(cfg.env)}</p>}
      </div>
    </footer>
  );
}

export function Layout() {
  const { t } = useI18n();
  const cfg = useConfig();
  const { pathname } = useLocation();
  useEffect(() => { scrollTo(0, 0); }, [pathname]);
  // баннер показывается и до загрузки конфигурации: по умолчанию считаем окружение тестовым
  const testMode = cfg ? cfg.pilotMode : true;
  return (
    <>
      <a href="#main" className="skip">{t.skip}</a>
      {testMode && <div className="test-banner" role="note"><div className="wrap">{t.testBanner}</div></div>}
      <Header />
      <main id="main" tabIndex={-1} key={pathname} className="page-enter"><Outlet /></main>
      <Footer />
      <MobileBar />
    </>
  );
}
