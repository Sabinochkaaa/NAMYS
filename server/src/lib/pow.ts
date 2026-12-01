import crypto from 'node:crypto';
import { hmac, safeEqual } from './secrets.js';
import { config } from '../config.js';

/**
 * Защита от ботов без трекинга (ТЗ 4.2): proof-of-work вместо reCAPTCHA.
 * Клиент ищет nonce, при котором sha256(challenge + ':' + nonce) начинается с N нулевых бит.
 * Вызов подписан HMAC, живёт 10 минут и принимается один раз.
 */
const used = new Map<string, number>();
const TTL = 10 * 60 * 1000;

export function issueChallenge() {
  const salt = crypto.randomBytes(16).toString('base64url');
  const exp = Date.now() + TTL;
  const difficulty = config.powDifficulty;
  const body = `${salt}.${exp}.${difficulty}`;
  return { challenge: `${body}.${hmac(body, 'pow')}`, difficulty };
}

function leadingZeroBits(buf: Buffer) {
  let bits = 0;
  for (const byte of buf) {
    if (byte === 0) { bits += 8; continue; }
    bits += Math.clz32(byte) - 24;
    break;
  }
  return bits;
}

export function verifyPow(challenge: string, nonce: string): boolean {
  const parts = challenge.split('.');
  if (parts.length !== 4) return false;
  const [salt, expS, diffS, sig] = parts;
  const body = `${salt}.${expS}.${diffS}`;
  if (!safeEqual(sig, hmac(body, 'pow'))) return false;
  const exp = Number(expS);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  if (used.has(salt)) return false;
  if (!/^[0-9]{1,12}$/.test(nonce)) return false;
  const h = crypto.createHash('sha256').update(`${challenge}:${nonce}`).digest();
  if (leadingZeroBits(h) < Number(diffS)) return false;
  used.set(salt, exp);
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, exp] of used) if (exp < now) used.delete(k);
}, 60_000).unref();
