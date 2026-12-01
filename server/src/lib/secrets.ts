import crypto from 'node:crypto';
import { q } from '../db.js';
import { config } from '../config.js';

let appKey: Buffer | null = null;

/**
 * Главный секрет приложения. Берётся из APP_SECRET, иначе генерируется один раз и хранится в БД.
 * Используется для HMAC (PoW, rate limit) и шифрования TOTP-секретов / chat_id.
 */
export async function initSecrets() {
  let secret = config.appSecret;
  if (!secret) {
    const r = await q<{ value: string }>(`SELECT value FROM app_secrets WHERE name='app_secret'`);
    if (r.rowCount) secret = r.rows[0].value;
    else {
      secret = crypto.randomBytes(32).toString('base64');
      await q(`INSERT INTO app_secrets(name, value) VALUES ('app_secret', $1) ON CONFLICT (name) DO NOTHING`, [secret]);
      secret = (await q<{ value: string }>(`SELECT value FROM app_secrets WHERE name='app_secret'`)).rows[0].value;
    }
  }
  appKey = crypto.createHash('sha256').update(secret).digest();
}

function key(): Buffer {
  if (!appKey) throw new Error('secrets not initialized');
  return appKey;
}

export function hmac(data: string, purpose = 'generic'): string {
  return crypto.createHmac('sha256', key()).update(purpose + ':' + data).digest('base64url');
}

export function seal(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

export function unseal(b64: string): string {
  const buf = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

export const sha256 = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}
