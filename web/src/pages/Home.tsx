import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { CipherDemo } from '../components/CipherDemo';
import { Reveal, SealCoin, useTilt } from '../components/Scene3D';
import { RegionMap } from '../components/RegionMap';
import { CinemaHero } from '../components/CinemaHero';

export default function Home() {
  const { t } = useI18n();
  const flow = ['received', 'in_review', 'need_info', 'transferred', 'resolved'];
  const stage = useTilt<HTMLDivElement>(9);
  return (
    <>
      <CinemaHero />

      <section className="section priv">
        <div className="wrap priv-grid">
          <Reveal>
            <h2>{t.priv_title}</h2>
            <p className="priv-text">{t.priv_text}</p>
          </Reveal>
          <div className="stage" ref={stage}>
            <div className="stage-inner">
              <div className="paper-back" aria-hidden="true" />
              <div className="paper-back two" aria-hidden="true" />
              <aside className="ledger" aria-labelledby="ledger-h">
                <h3 id="ledger-h">{t.ledger_title}</h3>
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
              <SealCoin />
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="how">
        <div className="wrap">
          <h2>{t.how_title}</h2>
          <ol className="steps">
            {t.how_steps.map(([h, p]) => (
              <li key={h} className="step3d"><Reveal><h3>{h}</h3><p>{p}</p></Reveal></li>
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
          <Reveal><CipherDemo /></Reveal>
        </div>
      </section>

      <section className="section">
        <div className="wrap split">
          <h2>{t.flow_title}</h2>
          <div>
            <p>{t.flow_text}</p>
            <Reveal>
              <ol className="statusline track" aria-label={t.flow_title}>
                {flow.map((s, i) => <li key={s} style={{ ['--i' as string]: i }}><span>{t.statuses[s][0]}</span></li>)}
              </ol>
            </Reveal>
          </div>
        </div>
      </section>

      <section className="section map-section">
        <div className="wrap">
          <div className="split" style={{ marginBottom: 24 }}>
            <h2 style={{ marginBottom: 0 }}>{t.map_title}</h2>
            <p>{t.map_text}</p>
          </div>
          <Reveal><RegionMap compact /></Reveal>
        </div>
      </section>

      <section className="section faq" id="faq">
        <div className="wrap split">
          <h2>{t.faq_title}</h2>
          <div>
            <Reveal>
              {t.faq.map(([q, a]) => (
                <details key={q}><summary>{q}</summary><p>{a}</p></details>
              ))}
            </Reveal>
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
