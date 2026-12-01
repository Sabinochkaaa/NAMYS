import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { REGIONS } from '../constants';

const KzMap3D = lazy(() => import('./KzMap3D').then((m) => ({ default: m.KzMap3D })));

interface Row { key: string; n: number | null }

// Пример для демонстрации (подписан на экране как пример): условные значения, не статистика
const DEMO: Record<string, number> = {
  almaty_city: 64, astana: 51, shymkent: 38, karaganda: 33, turkestan: 29, almaty_region: 26, east_kz: 22, aktobe: 19,
  zhambyl: 18, pavlodar: 15, kostanay: 14, atyrau: 13, mangystau: 12, abai: 11, kyzylorda: 10, akmola: 9,
  west_kz: 8, zhetisu: 7, north_kz: 6, ulytau: 5,
};

/** Публичная карта: реальные данные с порогом k-анонимности, в пилоте — «ожидание» и пример по кнопке */
export function RegionMap({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [k, setK] = useState(5);
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    api('/api/stats/public').then((s) => { setRows(s.byRegion); setK(s.k); }).catch(() => setRows([]));
  }, []);

  const real = useMemo(() => {
    const v: Record<string, number | null> = Object.fromEntries(REGIONS.map((r) => [r, 0]));
    for (const r of rows ?? []) v[r.key] = r.n;
    return v;
  }, [rows]);
  const enough = Object.values(real).some((n) => typeof n === 'number' && n >= k);
  const idle = !demo && !enough;
  const values = demo ? DEMO : real;

  return (
    <div className="regionmap">
      <div className="regionmap-bar">
        {!enough && (
          <div className="seg" role="group">
            <button className={!demo ? 'on' : ''} aria-pressed={!demo} onClick={() => setDemo(false)}>{t.map_live}</button>
            <button className={demo ? 'on' : ''} aria-pressed={demo} onClick={() => setDemo(true)}>{t.map_demo}</button>
          </div>
        )}
        {demo && <span className="demo-badge">{t.map_demo_badge}</span>}
        <span className="map-hint">{t.map_hint}</span>
      </div>
      <Suspense fallback={<div className="kzmap wait" style={{ height: compact ? 400 : 480 }} />}>
        <KzMap3D
          values={values}
          idle={idle}
          height={compact ? 400 : 480}
          label={(key) => t.regions[key] ?? key}
          format={(n) => (n === null ? t.map_hidden : n === 0 ? t.map_none : t.map_count(n))}
        />
      </Suspense>
      {idle && <p className="small muted map-note">{t.map_idle}</p>}
      <div className="map-foot">
        <span className="small muted">{t.map_credit}</span>
        {compact && <Link to="/stats" className="small">{t.map_more}</Link>}
      </div>
    </div>
  );
}
