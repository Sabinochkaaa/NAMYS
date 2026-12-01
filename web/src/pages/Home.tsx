import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { Ribbon3D } from '../components/Ribbon3D';
import { OfficialStats } from '../components/OfficialStats';

export default function Home() {
  const { t } = useI18n();
  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div className="wrap hero-grid">
          <div>
            <h1 id="hero-title">{t.hero.title}</h1>
            <p className="lead">{t.hero.lead}</p>
            <div className="ctas">
              <Link to="/report" className="btn primary">{t.hero.cta}</Link>
              <Link to="/status" className="btn secondary">{t.hero.status}</Link>
            </div>
            <p className="note">{t.hero.note}</p>
          </div>
          <Ribbon3D />
        </div>
      </section>

      <section className="section" id="how" aria-labelledby="how-title">
        <div className="wrap">
          <div className="section-head"><h2 id="how-title">{t.how.title}</h2></div>
          <ol className="steps">
            {t.how.steps.map(([h, p]) => <li key={h}><h3>{h}</h3><p>{p}</p></li>)}
          </ol>
        </div>
      </section>

      <section className="section" id="privacy" aria-labelledby="privacy-title">
        <div className="wrap">
          <div className="section-head"><h2 id="privacy-title">{t.privacy.title}</h2></div>
          <div className="privacy-grid">
            <div className="pcol no"><h3>{t.privacy.notCollectTitle}</h3><ul>{t.privacy.notCollect.map((x) => <li key={x}>{x}</li>)}</ul></div>
            <div className="pcol limit"><h3>{t.privacy.limitsTitle}</h3><ul>{t.privacy.limits.map((x) => <li key={x}>{x}</li>)}</ul></div>
            <div className="pcol tip"><h3>{t.privacy.tipsTitle}</h3><ul>{t.privacy.tips.map((x) => <li key={x}>{x}</li>)}</ul></div>
          </div>
          <p className="privacy-more"><Link to="/limits">{t.privacy.more}</Link></p>
        </div>
      </section>

      <OfficialStats />

      <section className="section" aria-labelledby="trust-title">
        <div className="wrap">
          <div className="section-head"><h2 id="trust-title">{t.trust.title}</h2></div>
          <div className="trust">
            {t.trust.items.map(([h, p]) => <div key={h}><h3>{h}</h3><p>{p}</p></div>)}
          </div>
        </div>
      </section>

      <section className="section faq" id="faq" aria-labelledby="faq-title">
        <div className="wrap">
          <div className="section-head"><h2 id="faq-title">{t.faq.title}</h2></div>
          {t.faq.items.map(([q, a]) => (
            <details key={q}><summary>{q}</summary><p>{a}</p></details>
          ))}
        </div>
      </section>

      <Urgent />
    </>
  );
}

export function Urgent() {
  const { t } = useI18n();
  return (
    <section className="urgent" aria-labelledby="urgent-title">
      <div className="wrap">
        <h2 id="urgent-title">{t.urgent.title}</h2>
        <p>{t.urgent.text}</p>
        <ul>{t.urgent.items.map(([n, s]) => <li key={n}><b><a href={`tel:${n}`} style={{ color: 'inherit', textDecoration: 'none' }}>{n}</a></b><span>{s}</span></li>)}</ul>
        <p className="note">{t.urgent.note}</p>
      </div>
    </section>
  );
}
