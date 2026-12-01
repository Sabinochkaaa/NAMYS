import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { BODIES_2024, REGION_2024, SOURCES, SPHERES_2024, TOTAL_2024, TREND } from '../data/kzOfficial';

const KzMap3D = lazy(() => import('./KzMap3D').then((m) => ({ default: m.KzMap3D })));

const CITIES = new Set(['astana', 'almaty_city', 'shymkent']);
const RANKED = Object.entries(REGION_2024).sort((a, b) => b[1] - a[1]);
const AVG = TOTAL_2024 / RANKED.length;

interface Cell { key: string; n: number | null }
interface Pub { byRegionSphere?: Record<string, Cell[]>; byRegion: Cell[]; k: number }

function Bars({ rows, label, max }: { rows: [string, number][]; label: (k: string) => string; max?: number }) {
  const top = max ?? Math.max(...rows.map((r) => r[1]));
  return (
    <ul className="ofbars">
      {rows.map(([k, n]) => (
        <li key={k}>
          <span className="l">{label(k)}</span>
          <span className="b" aria-hidden="true"><i style={{ width: `${(n / top) * 100}%` }} /></span>
          <span className="n">{n}</span>
        </li>
      ))}
    </ul>
  );
}

/** Первый блок после заставки: официальные цифры + кликабельная карта регионов */
export function OfficialStats() {
  const { t, lang } = useI18n();
  const [sel, setSel] = useState<string | null>(null);
  const [pub, setPub] = useState<Pub | null>(null);
  useEffect(() => { api<Pub>('/api/stats/public').then(setPub).catch(() => {}); }, []);

  const nf = useMemo(() => new Intl.NumberFormat(lang === 'kk' ? 'kk-KZ' : lang === 'en' ? 'en-US' : 'ru-RU', { maximumFractionDigits: 1 }), [lang]);
  const n = sel ? REGION_2024[sel] : TOTAL_2024;
  const rank = sel ? RANKED.findIndex(([k]) => k === sel) + 1 : 0;
  const ratio = sel ? REGION_2024[sel] / AVG : 1;
  const vs = ratio >= 1 ? `×${nf.format(ratio)}` : `−${Math.round((1 - ratio) * 100)}%`;
  const namys = sel ? pub?.byRegionSphere?.[sel]?.filter((c) => c.n !== null) ?? [] : [];

  const panel = useRef<HTMLElement>(null);
  const [mapH] = useState(() => (innerWidth < 600 ? 340 : 560));
  const pick = (k: string, fromList = false) => {
    setSel((cur) => (cur === k ? null : k));
    // на телефоне панель выше списка — показываем, что изменилось
    if (fromList && innerWidth < 960) panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <section className="official" aria-labelledby="of-title">
      <div className="wrap">
        <header className="of-head">
          <div>
            <p className="of-kicker">{t.of_kicker} · 2024</p>
            <h2 id="of-title">{t.of_title}</h2>
          </div>
          <p>{t.of_text}</p>
        </header>

        <dl className="of-kpi">
          {t.of_kpi.map(([big, small]) => (
            <div key={big}><dt>{small}</dt><dd>{big}</dd></div>
          ))}
        </dl>

        <div className="of-grid">
          <div className="of-map">
            <Suspense fallback={<div className="kzmap wait" style={{ height: mapH }} />}>
              <KzMap3D
                values={REGION_2024}
                height={mapH}
                tone="bronze"
                selected={sel}
                onSelect={(k) => pick(k)}
                label={(k) => t.regions[k] ?? k}
                format={(v) => (v == null ? '—' : t.of_cases(v))}
              />
            </Suspense>
            <p className="of-maphint small">{t.map_hint}</p>
          </div>

          <aside className="of-panel" aria-live="polite" ref={panel}>
            <div className="of-panel-top">
              <h3>{sel ? t.regions[sel] : t.of_country}</h3>
              {sel && <button type="button" className="linkbtn" onClick={() => setSel(null)}>{t.of_back}</button>}
            </div>
            <p className="of-big"><b>{nf.format(n)}</b> <span>{t.of_cases(n).replace(/^\S+\s/, '')}</span></p>
            {sel ? (
              <ul className="of-meta">
                <li>{t.of_rank(rank, RANKED.length)}</li>
                <li>{t.of_share(nf.format((n / TOTAL_2024) * 100))}</li>
                <li>{t.of_vs(vs)}</li>
                <li>{CITIES.has(sel) ? t.of_city : <>{t.of_center}: <b>{t.of_centers[sel]}</b></>}</li>
              </ul>
            ) : (
              <>
                <h4>{t.of_trend_t}</h4>
                <Bars rows={TREND.map((x) => [String(x.year), x.n])} label={(k) => k} max={1200} />
              </>
            )}

            <h4>{t.of_spheres_t}</h4>
            <Bars rows={SPHERES_2024} label={(k) => t.of_spheres[k] ?? k} />
            <h4>{t.of_bodies_t}</h4>
            <Bars rows={BODIES_2024.slice(0, sel ? 3 : 6)} label={(k) => t.of_bodies[k] ?? k} />
            {sel && <p className="of-note small">{t.of_national_note}</p>}

            {sel && (
              <div className="of-namys">
                <h4>{t.of_namys_t}</h4>
                {namys.length ? (
                  <Bars rows={namys.map((c) => [c.key, c.n as number])} label={(k) => t.spheres[k] ?? k} />
                ) : <p className="small muted">{t.of_namys_none}</p>}
              </div>
            )}
            <Link to={sel ? `/report?region=${sel}` : '/report'} className="btn gold of-cta">{sel ? t.of_report : t.hero_cta}</Link>
          </aside>
        </div>

        <div className="of-list">
          <h3>{t.of_list_t}</h3>
          <ol>
            {RANKED.map(([k, v]) => (
              <li key={k}>
                <button type="button" aria-pressed={sel === k} className={sel === k ? 'on' : ''} onClick={() => pick(k, true)}>
                  <span className="l">{t.regions[k]}</span>
                  <span className="b" aria-hidden="true"><i style={{ width: `${(v / RANKED[0][1]) * 100}%` }} /></span>
                  <span className="n">{v}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>

        <div className="of-foot">
          <p className="of-aware">{t.of_aware}</p>
          <div className="of-src">
            <span>{t.of_sources}:</span>
            {Object.values(SOURCES).map((s) => (
              <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">{s.title}</a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
