import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { api } from '../lib/api';

interface Row { key: string; n: number | null }
interface PublicStats { total: number; transferred: number; avgFirstResponseHours: number | null; byCategory: Row[]; byRegion: Row[]; k: number }

function Bars({ rows, label }: { rows: Row[]; label: (k: string) => string }) {
  const { t } = useI18n();
  const max = Math.max(1, ...rows.map((r) => r.n ?? 0));
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.key}>
          <span>{label(r.key)}</span>
          <span className="bar" aria-hidden="true"><i style={{ width: `${((r.n ?? 0) / max) * 100}%` }} /></span>
          <span className="n">{r.n ?? t.stats_hidden}</span>
        </li>
      ))}
    </ul>
  );
}

export default function Stats() {
  const { t } = useI18n();
  const [s, setS] = useState<PublicStats | null>(null);
  useEffect(() => { api<PublicStats>('/api/stats/public').then(setS).catch(() => {}); }, []);
  return (
    <div className="legal" style={{ maxWidth: 'var(--wrap)' }}>
      <div className="wrap">
        <h1>{t.stats_title}</h1>
        <p className="muted" style={{ maxWidth: '64ch' }}>{t.stats_text}</p>
        {!s ? <p style={{ marginTop: 32 }}>{t.loading}</p> : (
          <>
            <div className="bigfig">
              <div><b>{s.total}</b><span>{t.stats_total}</span></div>
              <div><b>{s.transferred}</b><span>{t.stats_transferred}</span></div>
              <div><b>{s.avgFirstResponseHours != null ? t.stats_hours(s.avgFirstResponseHours) : '—'}</b><span>{t.stats_response}</span></div>
            </div>
            {s.total < s.k ? <p className="muted">{t.stats_empty}</p> : (
              <div className="split">
                <div><h2>{t.stats_by_cat}</h2><Bars rows={s.byCategory} label={(k) => t.categories[k]?.[0] ?? k} /></div>
                <div><h2>{t.stats_by_region}</h2><Bars rows={s.byRegion} label={(k) => t.regions[k] ?? k} /></div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
