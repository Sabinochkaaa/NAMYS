import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fstatic from '@fastify/static';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { q } from './db.js';
import { initTelegram } from './lib/telegram.js';
import { openapiDocument } from './lib/openapi.js';
import { iamRoutes, staffSessionHook } from './modules/iam.js';
import { referenceRoutes } from './modules/reference.js';
import { intakeRoutes } from './modules/intake.js';
import { caseRoutes } from './modules/cases.js';
import { transferRoutes } from './modules/transfer.js';
import { STAFF, V1 } from './modules/common.js';

/**
 * Сборка приложения без запуска на порту: используется сервером (index.ts) и тестами (app.inject).
 * Перед вызовом должны быть выполнены sodiumReady(), migrate() и initSecrets().
 */
export async function buildApp({ telegram = true, logger = true, logStream }: { telegram?: boolean; logger?: boolean; logStream?: NodeJS.WritableStream } = {}) {
  const app = Fastify({
    trustProxy: true,
    connectionTimeout: 0,
    requestTimeout: 180_000, // загрузка и очистка видео может занять до 2 минут
    bodyLimit: 1_000_000,
    // Логи без IP, заголовков и тела запроса (ТЗ 6.1). Путь логируется без query-строки.
    logger: !logger ? false : {
      level: config.isProd ? 'warn' : 'debug', // в продакшене не пишем журнал каждого запроса
      ...(logStream ? { stream: logStream } : {}),
      serializers: {
        req: (req: { method?: string; url?: string }) => ({ method: req.method, url: (req.url ?? '').split('?')[0] }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
    },
  });

  const CSP_PUBLIC = [
    "default-src 'self'",
    // только свои скрипты; wasm-unsafe-eval нужен libsodium (Argon2id в браузере). SDK Telegram не грузится с CDN (ADR-0006)
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",
  ].join('; ');
  // админка: никаких фреймов, предпросмотр файлов — только из blob: в песочнице (sandbox) без скриптов
  const CSP_ADMIN = CSP_PUBLIC.replace(/frame-ancestors [^;]+/, "frame-ancestors 'none'");

  const hostOf = (req: { headers: Record<string, unknown> }) => String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  const isStaffPath = (url: string) => url.startsWith(STAFF) || url === '/admin' || url.startsWith('/admin/') || url.startsWith('/admin.html');

  /*
   * Разделение зон (ТЗ v2.0, п. 6, 13.2, 15): если задан ADMIN_HOST, API сотрудников и админка существуют
   * только на нём, а публичный хост о них не знает (404). Без ADMIN_HOST (пилот) — путь /admin на том же хосте.
   */
  app.addHook('onRequest', async (req, reply) => {
    if (!config.adminHost) return;
    const onAdmin = hostOf(req) === config.adminHost;
    const url = req.url.split('?')[0];
    if (url === '/healthz' || url.startsWith('/assets/') || url.startsWith('/fonts/') || url === '/favicon.svg') return;
    if (onAdmin && !isStaffPath(url) && url !== '/' && url !== `${V1}/openapi.json`) return reply.code(404).send({ error: 'not_found' });
    if (!onAdmin && isStaffPath(url)) return reply.code(404).send({ error: 'not_found' });
  });

  app.addHook('onSend', async (req, reply) => {
    const isAdmin = isStaffPath(req.url) || (config.adminHost !== null && hostOf(req) === config.adminHost);
    // воркер распознавания речи (Vosk/Emscripten) требует 'unsafe-eval' — только внутри изолированного воркера
    const isVoiceWorker = req.url.split('?')[0] === '/voice/vosk-worker.js';
    reply.header('content-security-policy', isVoiceWorker ? "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'" : isAdmin ? CSP_ADMIN : CSP_PUBLIC);
    reply.header('strict-transport-security', 'max-age=63072000; includeSubDomains; preload');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('permissions-policy', 'geolocation=(), camera=(), microphone=(self), display-capture=(), usb=(), serial=(), hid=(), payment=(), idle-detection=(), clipboard-read=(), interest-cohort=(), browsing-topics=(), private-state-token-issuance=()');
    // ресурсы сайта нельзя встроить с чужого сайта (утечка факта посещения через кэш/тайминг), DNS-предзагрузка выключена
    reply.header('cross-origin-resource-policy', 'same-origin');
    reply.header('x-dns-prefetch-control', 'off');
    if (isAdmin) reply.header('x-frame-options', 'DENY');
    // чувствительные ответы не кэшируются нигде (ТЗ v2.0, п. 7.4)
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    if (config.pilotMode) reply.header('x-namys-env', `${config.appEnv}; test-version`);
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.maxFileMb * 1024 * 1024, files: 1, fields: 5 } });

  app.get('/healthz', async () => {
    await q('SELECT 1');
    return { ok: true };
  });

  staffSessionHook(app);
  await app.register(iamRoutes);
  await app.register(referenceRoutes);
  await app.register(intakeRoutes);
  await app.register(caseRoutes);
  await app.register(transferRoutes);
  app.get(`${V1}/openapi.json`, async () => openapiDocument('2.0.0'));

  const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (existsSync(webDist)) {
    await app.register(fstatic, {
      root: webDist,
      wildcard: true,
      index: false, // «/» обрабатывается ниже: публичный index.html или admin.html в зависимости от хоста
      setHeaders: (res, filePath) => {
        res.header('cache-control', filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : filePath.endsWith('.html') ? 'no-store' : 'no-cache');
      },
    });
    app.get('/', (req, reply) => {
      const admin = config.adminHost ? hostOf(req) === config.adminHost : false;
      return reply.header('cache-control', 'no-store').sendFile(admin ? 'admin.html' : 'index.html');
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/assets/') || req.url.startsWith('/media/') || req.method !== 'GET') return reply.code(404).send({ error: 'not_found' });
      const admin = config.adminHost ? hostOf(req) === config.adminHost : isStaffPath(req.url);
      // HTML не кэшируется: формы, статус и чат всегда загружаются заново
      return reply.header('cache-control', 'no-store').sendFile(admin ? 'admin.html' : 'index.html');
    });
  }

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = (err as any).statusCode ?? 500;
    if (status >= 500) app.log.error({ msg: err.message, stack: err.stack });
    if ((err as any).code === 'totp_unreadable') return reply.code(409).send({ error: 'totp_unreadable' });
    reply.code(status).send({ error: status === 413 ? 'file_too_large' : status >= 500 ? 'server_error' : 'invalid' });
  });

  if (telegram) await initTelegram(app);
  return app;
}
