import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fstatic from '@fastify/static';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { q } from './db.js';
import { publicRoutes } from './routes/public.js';
import { adminRoutes } from './routes/admin.js';
import { initTelegram } from './lib/telegram.js';

/**
 * Сборка приложения без запуска на порту: используется сервером (index.ts) и тестами (app.inject).
 * Перед вызовом должны быть выполнены sodiumReady(), migrate() и initSecrets().
 */
export async function buildApp({ telegram = true, logger = true }: { telegram?: boolean; logger?: boolean } = {}) {
  const app = Fastify({
    trustProxy: true,
    connectionTimeout: 0,
    requestTimeout: 180_000, // загрузка и очистка видео может занять до 2 минут
    bodyLimit: 1_000_000,
    // Логи без IP, заголовков и тела запроса (ТЗ 6.1). Путь логируется без query-строки.
    logger: !logger ? false : {
      level: config.isProd ? 'warn' : 'debug', // в продакшене не пишем журнал каждого запроса
      serializers: {
        req: (req: { method?: string; url?: string }) => ({ method: req.method, url: (req.url ?? '').split('?')[0] }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
    },
  });

  const CSP_PUBLIC = [
    "default-src 'self'",
    // telegram-web-app.js подгружается только внутри Telegram; wasm-unsafe-eval нужен libsodium (Argon2id в браузере)
    "script-src 'self' 'wasm-unsafe-eval' https://telegram.org",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",
  ].join('; ');
  const CSP_ADMIN = CSP_PUBLIC.replace(/frame-ancestors [^;]+/, "frame-ancestors 'none'").replace(" https://telegram.org", '');

  app.addHook('onSend', async (req, reply) => {
    const isAdmin = req.url.startsWith('/admin') || req.url.startsWith('/api/admin');
    reply.header('content-security-policy', isAdmin ? CSP_ADMIN : CSP_PUBLIC);
    reply.header('strict-transport-security', 'max-age=63072000; includeSubDomains; preload');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('permissions-policy', 'geolocation=(), camera=(), microphone=(), interest-cohort=(), browsing-topics=()');
    if (isAdmin) reply.header('x-frame-options', 'DENY');
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.maxFileMb * 1024 * 1024, files: 1, fields: 5 } });

  app.get('/healthz', async () => {
    await q('SELECT 1');
    return { ok: true };
  });

  await app.register(publicRoutes);
  await app.register(adminRoutes);

  const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (existsSync(webDist)) {
    await app.register(fstatic, {
      root: webDist,
      wildcard: true,
      setHeaders: (res, filePath) => {
        res.header('cache-control', filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/assets/') || req.url.startsWith('/media/') || req.method !== 'GET') return reply.code(404).send({ error: 'not_found' });
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    });
  }

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = (err as any).statusCode ?? 500;
    if (status >= 500) app.log.error({ msg: err.message, stack: err.stack });
    reply.code(status).send({ error: status === 413 ? 'file_too_large' : status >= 500 ? 'server_error' : 'invalid' });
  });

  if (telegram) await initTelegram(app);
  return app;
}
