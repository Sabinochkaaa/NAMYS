import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { CipherDemo } from '../components/CipherDemo';

export default function Home() {
  const { t } = useI18n();
  const flow = ['received', 'in_review', 'need_info', 'transferred', 'resolved'];
  return (
    <>
      <section className="hero">
        <div className="wrap">
          <div>
            <h1 className="hero-title" aria-label={t.hero_title}>
              {t.hero_title.split(' ').map((w, i) => (
                <Fragment key={`${w}${i}`}><span className="w" aria-hidden="true"><span style={{ animationDelay: `${i * 45}ms` }}>{w}</span></span>{' '}</Fragment>
              ))}
            </h1>
            <p className="lead">{t.hero_text}</p>
            <div className="ctas">
              <Link to="/report" className="btn">{t.hero_cta}</Link>
              <Link to="/status" className="btn ghost">{t.hero_status}</Link>
            </div>
          </div>
          <aside className="ledger" aria-labelledby="ledger-h">
            <h2 id="ledger-h">{t.ledger_title}</h2>
            <dl>
              {t.ledger_rows.map(([k, v]) => (
                <div className="row" key={k}>
                  <dt>{k}</dt>
                  <dd><span className="blank" aria-hidden="true" /><span className="val">{v}</span></dd>
                </div>
              ))}
            </dl>
            <p className="foot">{t.ledger_foot}</p>
          </aside>
        </div>
      </section>

      <section className="section" id="how">
        <div className="wrap">
          <h2>{t.how_title}</h2>
          <ol className="steps">
            {t.how_steps.map(([h, p]) => (
              <li key={h}><h3>{h}</h3><p>{p}</p></li>
            ))}
          </ol>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="split" style={{ marginBottom: 32 }}>
            <h2 style={{ marginBottom: 0 }}>{t.demo_title}</h2>
            <p>{t.demo_text}</p>
          </div>
          <CipherDemo />
        </div>
      </section>

      <section className="section">
        <div className="wrap split">
          <h2>{t.flow_title}</h2>
          <div>
            <p>{t.flow_text}</p>
            <ol className="statusline" aria-label={t.flow_title}>
              {flow.map((s) => <li key={s}>{t.statuses[s][0]}</li>)}
            </ol>
          </div>
        </div>
      </section>

      <section className="section faq" id="faq">
        <div className="wrap split">
          <h2>{t.faq_title}</h2>
          <div>
            {t.faq.map(([q, a]) => (
              <details key={q}><summary>{q}</summary><p>{a}</p></details>
            ))}
          </div>
        </div>
      </section>

      <section className="urgent">
        <div className="wrap">
          <h2>{t.urgent_title}</h2>
          <p>{t.urgent_text}</p>
          <ul>
            {t.urgent_items.map(([b, s]) => (
              <li key={b}><b>{b}</b><span>{s}</span></li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}
