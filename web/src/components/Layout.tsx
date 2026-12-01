import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { LANGS, useI18n } from '../i18n';
import { useConfig } from '../config';
import { isTelegram } from '../lib/telegram';
import { Seal } from './Seal';

/** «Быстрый выход»: стирает историю вкладки и уводит на нейтральный сайт (ТЗ 4.2) */
export function quickExit() {
  try {
    sessionStorage.clear();
    history.replaceState(null, '', '/');
  } catch { /* noop */ }
  document.body.innerHTML = '';
  location.replace('https://www.google.com/search?q=%D0%BF%D0%BE%D0%B3%D0%BE%D0%B4%D0%B0');
}

export function Header() {
  const { t, lang, setLang } = useI18n();
  return (
    <header className="header">
      <div className="wrap">
        <Link to="/" className="logo" aria-label="NAMYS">
          <Seal size={30} />
          <b>NAMYS</b>
          <span>{t.brandLine}</span>
        </Link>
        <nav className="nav" aria-label="main">
          <NavLink to="/report" className="hide-m">{t.nav_report}</NavLink>
          <NavLink to="/status" className="hide-m">{t.nav_status}</NavLink>
          <NavLink to="/stats" className="hide-m">{t.nav_stats}</NavLink>
          <div className="langs" role="group" aria-label={t.langSwitch}>
            {LANGS.map((l) => (
              <button key={l.code} lang={l.code} className={lang === l.code ? 'on' : ''} aria-pressed={lang === l.code} title={l.name}
                onClick={() => setLang(l.code)}>{l.short}</button>
            ))}
          </div>
          <button className="exit" onClick={quickExit} title={t.quickExitHint}>{t.quickExit}</button>
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  const { t } = useI18n();
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="links">
          <Link to="/privacy">{t.footer_privacy}</Link>
          <Link to="/rules">{t.footer_rules}</Link>
          <Link to="/stats">{t.nav_stats}</Link>
          <Link to="/play">{t.nav_play}</Link>
          {!isTelegram() && <a href="/admin">{t.footer_staff}</a>}
        </div>
        <p>{t.footer_legal}</p>
      </div>
    </footer>
  );
}

/** На телефоне шапка без ссылок — главные действия всегда под большим пальцем */
function MobileBar() {
  const { t } = useI18n();
  const path = useLocation().pathname;
  if (path.startsWith('/report')) return null;
  return (
    <nav className="mbar" aria-label={t.mnav_menu}>
      <NavLink to="/status">{t.nav_status}</NavLink>
      <NavLink to="/stats">{t.nav_stats}</NavLink>
      <Link to="/report" className="mbar-cta">{t.nav_report}</Link>
    </nav>
  );
}

export function Layout() {
  const { t } = useI18n();
  const cfg = useConfig();
  const home = useLocation().pathname === '/';
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const on = () => setSolid(scrollY > 40);
    on();
    addEventListener('scroll', on, { passive: true });
    return () => removeEventListener('scroll', on);
  }, []);
  useEffect(() => { scrollTo(0, 0); }, [home]);
  return (
    <>
      <div className={`topbar ${home ? 'over' : ''} ${solid ? 'solid' : ''}`}>
        {cfg?.pilotMode && (
          <div className="pilot" role="status"><div className="wrap">{t.pilot}</div></div>
        )}
        <Header />
      </div>
      <main id="main"><Outlet /></main>
      <MobileBar />
      <Footer />
    </>
  );
}
