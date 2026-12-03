import { lazy, Suspense, useEffect } from 'react';
import { useA11y } from '../lib/a11y';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { LANGS, useI18n } from '../i18n';
import { useConfig } from '../config';
import { isTelegram } from '../lib/telegram';
import { quickExit } from '../lib/memory';
import { Logo } from './Logo';
import { A11yMenu, HoverReader } from './A11yPanel';
const VoiceAssistant = lazy(() => import('./VoiceAssistant').then((m) => ({ default: m.VoiceAssistant })));

export function Header() {
  const { t, lang, setLang } = useI18n();
  return (
    <header className="header">
      <div className="wrap">
        <Link to="/" className="logo" aria-label="NAMYS">
          <Logo />
        </Link>
        <nav className="nav" aria-label={t.nav.menu}>
          <NavLink to="/report" className="nav-link">{t.nav.report}</NavLink>
          <NavLink to="/status" className="nav-link">{t.nav.status}</NavLink>
          <NavLink to="/limits" className="nav-link">{t.nav.privacy}</NavLink>
          <NavLink to="/stats" className="nav-link">{t.nav.stats}</NavLink>
          <NavLink to="/game" className="nav-link">{t.nav.game}</NavLink>
          <NavLink to="/about" className="nav-link nav-extra">{t.nav.about}</NavLink>
        </nav>
        <A11yMenu />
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
  if (path.startsWith('/report')) return null;
  return (
    <nav className="mbar" aria-label={t.nav.menu}>
      <NavLink to="/status" aria-label={t.nav.status}>{t.nav.statusShort}</NavLink>
      <NavLink to="/stats">{t.nav.stats}</NavLink>
      <NavLink to="/game">{t.nav.game}</NavLink>
      <Link to="/report" className="cta">{t.nav.report}</Link>
    </nav>
  );
}

export function Footer() {
  const { t } = useI18n();
  const cfg = useConfig();
  return (
    <footer className="footer">
      <div className="wrap footer-grid">
        <div className="footer-brand">
          <Logo />
          <p>{t.brandLine}</p>
          <Link to="/about" className="footer-reg">{t.themis.registered}<br /><b>{t.themis.irn}</b></Link>
        </div>
        <nav className="footer-col" aria-label={t.nav.menu}>
          <Link to="/report">{t.nav.report}</Link>
          <Link to="/status">{t.nav.status}</Link>
          <Link to="/stats">{t.nav.stats}</Link>
          <Link to="/game">{t.nav.game}</Link>
          <Link to="/about">{t.footer.about}</Link>
        </nav>
        <nav className="footer-col" aria-label={t.footer.privacy}>
          <Link to="/limits">{t.footer.limits}</Link>
          <Link to="/privacy">{t.footer.privacy}</Link>
          <Link to="/rules">{t.footer.rules}</Link>
          <Link to="/help">{t.footer.help}</Link>
          {!isTelegram() && <a href="/admin">{t.footer.staff}</a>}
        </nav>
      </div>
      <div className="wrap footer-legal">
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
      <HoverReader />
      <Voice />
      <Header />
      <main id="main" tabIndex={-1} key={pathname} className="page-enter site"><Outlet /></main>
      <Footer />
      <MobileBar />
    </>
  );
}

function Voice() {
  const { prefs } = useA11y();
  return prefs.voice ? <Suspense fallback={null}><VoiceAssistant /></Suspense> : null;
}
