import crypto from 'node:crypto';

/**
 * Ограничение частоты без хранения IP (ТЗ 5): ключ — HMAC от адреса с солью,
 * которая меняется каждый час и живёт только в памяти процесса. Через час
 * счётчик и соль исчезают, восстановить адрес невозможно. Ничего не пишется на диск.
 */
let salt = crypto.randomBytes(32);
let buckets = new Map<string, { count: number; reset: number }>();

setInterval(() => {
  salt = crypto.randomBytes(32);
  buckets = new Map();
}, 60 * 60 * 1000).unref();

export function clientKey(ip: string | undefined, scope: string) {
  return crypto.createHmac('sha256', salt).update(`${scope}:${ip ?? 'none'}`).digest('base64url');
}

export function hit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  b.count += 1;
  return b.count <= limit;
}
