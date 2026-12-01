import { config, productionGateProblems } from './config.js';
import { migrate, pool, q, tx } from './db.js';
import { initSecrets } from './lib/secrets.js';
import { sodiumReady } from './lib/envelope.js';
import { setupToken } from './modules/iam.js';
import { audit } from './lib/audit.js';
import { buildApp } from './app.js';

/**
 * Retention (ТЗ v2.0, п. 10.1): закрытые дела удаляются по сроку хранения, кроме дел под legal hold.
 * Истёкшие сессии и одобрения доступа к контактам очищаются.
 */
async function retention() {
  const due = await q<{ id: string; code: string }>(
    `SELECT id, code FROM reports r WHERE closed_at IS NOT NULL AND closed_at < now() - ($1 || ' days')::interval
        AND NOT EXISTS (SELECT 1 FROM legal_holds h WHERE h.report_id=r.id AND h.released_at IS NULL)`,
    [String(config.retentionDays)],
  );
  for (const r of due.rows) {
    await tx(async (c) => {
      await c.query(`INSERT INTO deletion_requests(report_id, report_code, source, state, decided_at) VALUES ($1,$2,'retention','completed',now())`, [r.id, r.code]);
      await c.query('DELETE FROM legal_holds WHERE report_id=$1 AND released_at IS NOT NULL', [r.id]);
      await c.query('DELETE FROM reports WHERE id=$1', [r.id]);
    });
  }
  if (due.rowCount) await audit(null, 'retention.deleted', null, { count: due.rowCount });
  await q(`DELETE FROM staff_sessions WHERE last_seen < now() - interval '1 day'`);
  await q(`UPDATE approvals SET state='expired' WHERE state='approved' AND kind='vault_access' AND valid_until < now()`);
}

const gate = productionGateProblems();
if (gate.length) {
  console.error('[namys] Production-режим (PILOT_MODE=false) заблокирован:\n - ' + gate.join('\n - '));
  process.exit(1);
}

await sodiumReady();
await migrate();
await initSecrets();
const app = await buildApp();
setInterval(() => retention().catch((e) => app.log.error(e.message)), 3600_000).unref();
retention().catch(() => {});
await app.listen({ port: config.port, host: config.host });

// Корректная остановка при передеплое: дожидаемся текущих запросов, закрываем пул БД
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, async () => {
    app.log.warn(`${sig}: остановка`);
    const t = setTimeout(() => process.exit(1), 20_000).unref();
    try { await app.close(); await pool.end(); } finally { clearTimeout(t); process.exit(0); }
  });
}

const users = (await q<{ n: number }>('SELECT count(*)::int n FROM staff_users')).rows[0].n;
if (users === 0) {
  console.log('\n================ NAMYS: первичная настройка ================');
  console.log(`Откройте ${config.publicUrl}/admin и введите токен настройки:`);
  console.log(`  ${setupToken}`);
  console.log('Токен меняется при каждом перезапуске и перестаёт работать после создания администратора.');
  console.log('============================================================\n');
}
