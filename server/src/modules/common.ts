import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { q } from '../db.js';
import { hmac, safeEqual } from '../lib/secrets.js';

export const V1 = '/api/v1';
export const STAFF = '/api/v1/staff';

export const B64 = /^[A-Za-z0-9+/=]+$/;
/** Шифротекст в base64 (sealed box / secretbox) */
export const ct = (max: number) => z.string().min(40).max(max).regex(B64);
export const uuid = z.uuid();

/** OWASP: Argon2id m=19 MiB, t=2, p=1 — для проверочных значений заявителя и паролей сотрудников */
export const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

// --- подписанные токены без состояния; живут только в памяти вкладки (не cookie, не storage) ---
export function signToken(kind: string, id: string, ttlMs: number) {
  const exp = Date.now() + ttlMs;
  const body = `${id}.${exp}`;
  return `${body}.${hmac(body, kind)}`;
}
export function readToken(kind: string, token: string | undefined): string | null {
  if (!token) return null;
  const [id, exp, sig] = token.split('.');
  if (!id || !exp || !sig) return null;
  if (!safeEqual(sig, hmac(`${id}.${exp}`, kind))) return null;
  if (Number(exp) < Date.now()) return null;
  return id;
}
export function bearer(req: FastifyRequest) {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : undefined;
}

export async function orgPublicKey(purpose: 'reports' | 'contacts') {
  const r = await q<{ public_key: string }>('SELECT public_key FROM org_keys WHERE purpose=$1', [purpose]);
  return r.rows[0]?.public_key ?? null;
}

/** Случайная задержка 150–400 мс: ответы на неверный код и неверную фразу неотличимы по времени */
export const jitter = () => new Promise((r) => setTimeout(r, 150 + Math.random() * 250));
