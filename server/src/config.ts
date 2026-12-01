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
