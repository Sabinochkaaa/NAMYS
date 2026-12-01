import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { BODIES_2024, REGION_2024, SOURCES, SPHERES_2024, TOTAL_2024, TREND } from '../data/kzOfficial';

const KzMap3D = lazy(() => import('./KzMap3D').then((m) => ({ default: m.KzMap3D })));

const CITIES = new Set(['astana', 'almaty_city', 'shymkent']);
const RANKED = Object.entries(REGION_2024).sort((a, b) => b[1] - a[1]);
const AVG = TOTAL_2024 / RANKED.length;

function Bars({ rows, label, max }: { rows: [string, number][]; label: (k: string) => string; max?: number }) {
  const top = max ?? Math.max(...rows.map((r) => r[1]));
  return (
    <ul className="ofbars">
      {rows.map(([k, n]) => (
        <li key={k}>
          <span>{label(k)}</span>
          <span className="b" aria-hidden="true"><i style={{ width: `${(n / top) * 100}%` }} /></span>
          <span className="n">{n}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Официальные открытые данные о коррупционных преступлениях (не данные NAMYS).
 * Публичная статистика обращений NAMYS — этап 3 после правовой оценки (ТЗ v2.0, п. 2, 2.1).
 */
export function OfficialStats({ standalone = false }: { standalone?: boolean }) {
  const { t, lang } = useI18n();
  const [sel, setSel] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  const [mapH] = useState(() => (innerWidth < 600 ? 340 : 520));
  const nf = useMemo(() => new Intl.NumberFormat(lang === 'kk' ? 'kk-KZ' : 'ru-RU', { maximumFractionDigits: 1 }), [lang]);

  const n = sel ? REGION_2024[sel] : TOTAL_2024;
  const rank = sel ? RANKED.findIndex(([k]) => k === sel) + 1 : 0;
  const ratio = sel ? REGION_2024[sel] / AVG : 1;
  const vs = ratio >= 1 ? `×${nf.format(ratio)}` : `−${Math.round((1 - ratio) * 100)}%`;

  const pick = (k: string, fromList = false) => {
    setSel((cur) => (cur === k ? null : k));
    if (fromList && innerWidth < 960) panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const Head = standalone ? 'h1' : 'h2';

  return (
    <section className={`section official${standalone ? ' page' : ''}`} aria-labelledby="of-title">
      <div className="wrap">
        <div className="section-head">
          <Head id="of-title">{t.of.title}</Head>
          <p>{t.of.text}</p>
        </div>

        <dl className="of-kpi">
          {t.of.kpi.map(([big, small]) => <div key={big}><dt>{small}</dt><dd>{big}</dd></div>)}
        </dl>

        <div className="of-grid">
          <div className="of-map">
            <Suspense fallback={<div className="kzmap" style={{ height: mapH }} />}>
              <KzMap3D
                values={REGION_2024}
                height={mapH}
                tone="civic"
                selected={sel}
                onSelect={(k) => pick(k)}
                label={(k) => t.regions[k] ?? k}
                format={(v) => (v == null ? '—' : `${v} ${t.of.cases(v)}`)}
                fallbackText={t.of.list}
              />
            </Suspense>
            <p className="of-maphint small">{t.of.mapHint}</p>
          </div>

          <aside className="of-panel" aria-live="polite" ref={panel}>
            <div className="of-panel-top">
              <h3>{sel ? t.regions[sel] : t.of.country}</h3>
              {sel && <button type="button" className="linkbtn" onClick={() => setSel(null)}>{t.of.back}</button>}
            </div>
            <p className="of-big"><b>{nf.format(n)}</b> <span>{t.of.cases(n)}</span></p>
            {sel ? (
              <ul className="of-meta">
                <li>{t.of.rank(rank, RANKED.length)}</li>
                <li>{t.of.share(nf.format((n / TOTAL_2024) * 100))}</li>
                <li>{t.of.vs(vs)}</li>
                <li>{CITIES.has(sel) ? t.of.city : <>{t.of.center}: <b>{t.of.centers[sel]}</b></>}</li>
              </ul>
            ) : (
              <>
                <h4>{t.of.trend}</h4>
                <Bars rows={TREND.map((x) => [String(x.year), x.n])} label={(k) => k} max={1200} />
              </>
            )}
            <h4>{t.of.spheres}</h4>
            <Bars rows={SPHERES_2024} label={(k) => t.of.sphereNames[k] ?? k} />
            <h4>{t.of.bodies}</h4>
            <Bars rows={BODIES_2024.slice(0, sel ? 3 : 6)} label={(k) => t.of.bodyNames[k] ?? k} />
            {sel && <p className="of-note small">{t.of.nationalNote}</p>}
            <Link to={sel ? `/report?region=${sel}` : '/report'} className="btn primary of-cta">{sel ? t.of.reportHere : t.hero.cta}</Link>
          </aside>
        </div>

        <div className="of-list">
          <h3>{t.of.list}</h3>
          <ol>
            {RANKED.map(([k, v]) => (
              <li key={k}>
                <button type="button" aria-pressed={sel === k} onClick={() => pick(k, true)}>
                  <span>{t.regions[k]}</span>
                  <span className="b" aria-hidden="true"><i style={{ width: `${(v / RANKED[0][1]) * 100}%` }} /></span>
                  <span className="n">{v}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>

        <div className="of-foot">
          <p>{t.of.reorg}</p>
          <div className="of-src">
            <span>{t.of.sources}:</span>
            {Object.values(SOURCES).map((s) => (
              <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">{s.title}</a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
