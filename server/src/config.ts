const env = process.env;

function int(name: string, def: number): number {
  const v = env[name];
  if (!v) return def;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}

if (env.NODE_ENV === 'production' && !env.DATABASE_URL) {
  console.error('[namys] DATABASE_URL не задана. Добавьте строку подключения Supabase (Session pooler) в переменные Railway.');
  process.exit(1);
}

export const config = {
  port: int('PORT', 8080),
  host: env.HOST ?? '0.0.0.0',
  databaseUrl: env.DATABASE_URL ?? 'postgres://localhost:5432/namys',
  databaseSsl: (env.DATABASE_SSL ?? (env.DATABASE_URL?.includes('supabase') ? 'true' : 'false')) === 'true',
  /** Публичный адрес сайта (для Telegram Mini App и ссылок в боте) */
  publicUrl: (env.PUBLIC_URL ?? (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:8080')).replace(/\/$/, ''),
  /** Пилотный режим: баннер «Тестовая версия» (ТЗ 8.1). Выключать только на своём сервере. */
  pilotMode: (env.PILOT_MODE ?? 'true') !== 'false',
  appSecret: env.APP_SECRET,
  telegramToken: env.TELEGRAM_BOT_TOKEN,
  telegramWebhookSecret: env.TELEGRAM_WEBHOOK_SECRET,
  maxFileMb: int('MAX_FILE_MB', 20),
  maxMediaSeconds: int('MAX_MEDIA_SECONDS', 600),
  /**
   * Отдельный origin для админ-панели (ТЗ v2.0, п. 15), например admin.namys.kz.
   * Если задан, API сотрудников и интерфейс админки отвечают только на этом хосте, а публичный хост их не знает.
   */
  adminHost: (env.ADMIN_HOST ?? '').toLowerCase() || null,
  /** Режим окружения: development | staging | production. В staging/development — только синтетические данные. */
  appEnv: (env.APP_ENV ?? (env.NODE_ENV !== 'production' ? 'development' : (env.PILOT_MODE ?? 'true') !== 'false' ? 'staging' : 'production')) as 'development' | 'staging' | 'production',
  maxFiles: int('MAX_FILES', 10),
  powDifficulty: int('POW_DIFFICULTY', 18),
  reportsPerHourPerClient: int('RATE_REPORTS_PER_HOUR', 5),
  retentionDays: int('RETENTION_DAYS', 365),
  staffIdleMinutes: int('STAFF_IDLE_MINUTES', 15),
  clamavHost: env.CLAMAV_HOST,
  clamavPort: int('CLAMAV_PORT', 3310),
  /** Белый список подсетей для админки, через запятую (пусто — без ограничения) */
  adminAllowlist: (env.ADMIN_IP_ALLOWLIST ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  isProd: env.NODE_ENV === 'production',
};

/**
 * Production-gate: «боевой» режим без баннера запрещён, пока не заданы внешние секреты и антивирус.
 * Это техническая часть gate; юридическая (хостинг в РК, договоры, пентест) — в docs/DEPLOYMENT.md.
 */
export function productionGateProblems(): string[] {
  if (config.pilotMode) return [];
  const p: string[] = [];
  if (!config.appSecret || config.appSecret.length < 32) p.push('APP_SECRET (≥32 символа) должен приходить из менеджера секретов, а не из БД');
  if (!config.clamavHost) p.push('CLAMAV_HOST не задан: файлы нельзя принимать без антивирусной проверки');
  if (!config.adminHost) p.push('ADMIN_HOST не задан: админ-панель должна быть на отдельном origin');
  if (!config.publicUrl.startsWith('https://')) p.push('PUBLIC_URL должен быть https://');
  return p;
}
