// Нагрузочный тест (ТЗ v2.0, п. 12): 200 одновременных соединений на типовые запросы без загрузки файлов.
// Запуск: BASE_URL=http://localhost:8080 REPORTER_TOKEN=... node scripts/load-test.mjs
import autocannon from 'autocannon';

const base = process.env.BASE_URL ?? 'http://localhost:8080';
const scenarios = [
  { title: 'Главная страница (HTML)', url: `${base}/` },
  { title: 'Конфигурация клиента (БД)', url: `${base}/api/v1/config` },
  { title: 'Справочники', url: `${base}/api/v1/reference` },
  ...(process.env.REPORTER_TOKEN ? [{ title: 'Статус обращения заявителя (БД, 4 запроса)', url: `${base}/api/v1/me/report`, headers: { authorization: `Bearer ${process.env.REPORTER_TOKEN}` } }] : []),
];
let failed = false;
for (const s of scenarios) {
  const r = await autocannon({ url: s.url, headers: s.headers, connections: 200, duration: 15, timeout: 10 });
  const ok = r.latency.p97_5 <= 500 && r.non2xx === 0 && r.errors === 0;
  failed ||= !ok;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${s.title}: ${Math.round(r.requests.average)} rps, p50 ${r.latency.p50} мс, p90 ${r.latency.p90} мс, p97.5 ${r.latency.p97_5} мс, ошибок ${r.errors}, non-2xx ${r.non2xx}`);
}
process.exit(failed ? 1 : 0);
