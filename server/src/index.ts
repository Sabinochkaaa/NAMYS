import { config } from './config.js';
import { migrate, pool, q } from './db.js';
import { initSecrets } from './lib/secrets.js';
import { sodiumReady } from './lib/envelope.js';
import { setupToken } from './routes/admin.js';
import { audit } from './lib/audit.js';
import { buildApp } from './app.js';

/** Удаление закрытых обращений по сроку хранения (ТЗ 6.4) */
async function retention() {
  const r = await q(
    `DELETE FROM reports WHERE closed_at IS NOT NULL AND closed_at < now() - ($1 || ' days')::interval RETURNING id`,
    [String(config.retentionDays)],
  );
  if (r.rowCount) await audit(null, 'retention.deleted', null, { count: r.rowCount });
  await q(`DELETE FROM staff_sessions WHERE last_seen < now() - interval '1 day'`);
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
