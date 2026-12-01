import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { q, tx } from '../db.js';
import { config } from '../config.js';
import { issueChallenge, verifyPow } from '../lib/pow.js';
import { clientKey, hit } from '../lib/ratelimit.js';
import { hmac, safeEqual, seal } from '../lib/secrets.js';
import { sanitize, RejectedFile } from '../lib/sanitize.js';
import { scan } from '../lib/clamav.js';
import { encryptForOrg, isValidPublicKey } from '../lib/envelope.js';
import { verifyInitData } from '../lib/telegram.js';
import { storage } from '../lib/storage.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANONYMITY, CATEGORIES, CODE_RE, FINAL_STATUSES, REGIONS, SPHERES } from '../constants.js';

const B64 = /^[A-Za-z0-9+/=]+$/;
const ct = (max: number) => z.string().min(40).max(max).regex(B64);

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const; // OWASP: Argon2id m=19MiB t=2

// --- подписанные токены без состояния (не cookie: живут только в памяти вкладки) ---
function signToken(kind: string, id: string, ttlMs: number) {
  const exp = Date.now() + ttlMs;
  const body = `${id}.${exp}`;
  return `${body}.${hmac(body, kind)}`;
}
function readToken(kind: string, token: string | undefined): string | null {
  if (!token) return null;
  const [id, exp, sig] = token.split('.');
  if (!id || !exp || !sig) return null;
  if (!safeEqual(sig, hmac(`${id}.${exp}`, kind))) return null;
  if (Number(exp) < Date.now()) return null;
  return id;
}
function bearer(req: FastifyRequest) {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : undefined;
}

async function orgPublicKey(purpose: 'reports' | 'contacts') {
  const r = await q<{ public_key: string }>('SELECT public_key FROM org_keys WHERE purpose=$1', [purpose]);
  return r.rows[0]?.public_key ?? null;
}

const MEDIA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../web/dist/media');
const heroVideo = existsSync(path.join(MEDIA, 'hero.mp4'));
const heroImage = existsSync(path.join(MEDIA, 'hero.jpg'));

// Попытки входа по коду: счётчик в памяти, без IP
const codeAttempts = new Map<string, { n: number; until: number }>();

export async function publicRoutes(app: FastifyInstance) {
  app.get('/api/config', async () => ({
    pilotMode: config.pilotMode,
    keys: { reports: await orgPublicKey('reports'), contacts: await orgPublicKey('contacts') },
    maxFileMb: config.maxFileMb,
    maxFiles: config.maxFiles,
    telegram: Boolean(config.telegramToken),
    hero: { video: heroVideo, image: heroImage },
  }));

  app.get('/api/pow', async () => issueChallenge());

  // ---------- подача обращения ----------
  const ReportIn = z.object({
    code: z.string().regex(CODE_RE),
    authSecret: z.string().regex(/^[0-9a-f]{64}$/),
    reporterPk: z.string().regex(B64),
    category: z.enum(CATEGORIES),
    sphere: z.enum(SPHERES),
    region: z.enum(REGIONS),
    eventPeriod: z.string().max(40).optional().nullable(),
    anonymity: z.enum(ANONYMITY),
    lang: z.enum(['ru', 'kk', 'en']),
    bodyCt: ct(200_000),
    contactCt: ct(10_000).optional().nullable(),
    pow: z.object({ challenge: z.string().max(300), nonce: z.string().max(12) }),
  });

  app.post('/api/reports', { bodyLimit: 300_000 }, async (req, reply) => {
    const parsed = ReportIn.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid' });
    const b = parsed.data;
    if (!hit(clientKey(req.ip, 'report'), config.reportsPerHourPerClient, 3600_000)) return reply.code(429).send({ error: 'rate_limited' });
    if (!verifyPow(b.pow.challenge, b.pow.nonce)) return reply.code(400).send({ error: 'pow_failed' });
    if (!isValidPublicKey(b.reporterPk)) return reply.code(400).send({ error: 'invalid' });
    if (!(await orgPublicKey('reports'))) return reply.code(503).send({ error: 'not_configured' });
    if (b.anonymity !== 'anonymous' && !b.contactCt) return reply.code(400).send({ error: 'contact_required' });
    if (b.anonymity === 'anonymous' && b.contactCt) return reply.code(400).send({ error: 'invalid' });

    const authHash = await argonHash(b.authSecret, ARGON);
    try {
      const id = await tx(async (c) => {
        const r = await c.query<{ id: string }>(
          `INSERT INTO reports(code, auth_hash, reporter_pk, category, sphere, region, event_period, anonymity, lang, body_ct)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [b.code, authHash, b.reporterPk, b.category, b.sphere, b.region, b.eventPeriod ?? null, b.anonymity, b.lang, b.bodyCt],
        );
        if (b.contactCt) await c.query('INSERT INTO report_contacts(report_id, contact_ct) VALUES ($1,$2)', [r.rows[0].id, b.contactCt]);
        return r.rows[0].id;
      });
      return { uploadToken: signToken('upload', id, 30 * 60_000) };
    } catch (e: any) {
      if (e?.code === '23505') return reply.code(409).send({ error: 'code_taken' });
      throw e;
    }
  });

  // ---------- загрузка файлов: очистка → проверка → шифрование ----------
  async function acceptFile(req: FastifyRequest, reportId: string, messageId: string | null, limit: number) {
    const count = await q<{ n: string }>(
      messageId ? 'SELECT count(*) n FROM report_files WHERE message_id=$1' : 'SELECT count(*) n FROM report_files WHERE report_id=$1 AND message_id IS NULL',
      [messageId ?? reportId],
    );
    if (Number(count.rows[0].n) >= limit) return { status: 400, error: 'too_many_files' };
    const orgPk = await orgPublicKey('reports');
    if (!orgPk) return { status: 503, error: 'not_configured' };

    const part = await req.file({ limits: { fileSize: config.maxFileMb * 1024 * 1024, files: 1 } });
    if (!part) return { status: 400, error: 'no_file' };
    const raw = await part.toBuffer().catch(() => null);
    if (!raw || part.file.truncated) return { status: 413, error: 'file_too_large' };

    let clean;
    try {
      clean = await sanitize(raw);
    } catch (e) {
      if (e instanceof RejectedFile) return { status: 415, error: e.message };
      throw e;
    } finally {
      raw.fill(0);
    }
    let scanStatus: 'clean' | 'skipped';
    try {
      scanStatus = await scan(clean.data);
    } catch {
      return { status: 422, error: 'infected' };
    }
    const enc = encryptForOrg(clean.data, orgPk, part.filename || 'file');
    clean.data.fill(0);
    await tx(async (c) => {
      const f = await c.query<{ id: string }>(
        `INSERT INTO report_files(report_id, message_id, kind, mime, size_bytes, key_sealed, iv, name_ct, scan_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [reportId, messageId, clean.kind, clean.mime, enc.ct.length - 16, enc.keySealed, enc.iv, enc.nameCt, scanStatus],
      );
      await storage.put(f.rows[0].id, enc.ct, c);
    });
    return { status: 200, kind: clean.kind };
  }

  app.post('/api/reports/files', async (req, reply) => {
    const reportId = readToken('upload', req.headers['x-upload-token'] as string | undefined);
    if (!reportId) return reply.code(401).send({ error: 'unauthorized' });
    const r = await acceptFile(req, reportId, null, config.maxFiles);
    return reply.code(r.status).send(r);
  });

  // ---------- вход заявителя по коду и фразе ----------
  const SessionIn = z.object({ code: z.string().regex(CODE_RE), authSecret: z.string().regex(/^[0-9a-f]{64}$/) });

  app.post('/api/session', async (req, reply) => {
    const parsed = SessionIn.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid' });
    if (!hit(clientKey(req.ip, 'session'), 20, 15 * 60_000)) return reply.code(429).send({ error: 'rate_limited' });
    const { code, authSecret } = parsed.data;
    const att = codeAttempts.get(code);
    if (att && att.until > Date.now() && att.n >= 5) return reply.code(429).send({ error: 'rate_limited' });

    const r = await q<{ id: string; auth_hash: string }>('SELECT id, auth_hash FROM reports WHERE code=$1', [code]);
    // одинаковое время ответа при неверном коде и неверной фразе
    const ok = r.rowCount
      ? await argonVerify(r.rows[0].auth_hash, authSecret)
      : (await argonHash(authSecret, ARGON), false);
    if (!ok) {
      const cur = codeAttempts.get(code);
      codeAttempts.set(code, { n: (cur && cur.until > Date.now() ? cur.n : 0) + 1, until: Date.now() + 15 * 60_000 });
      return reply.code(401).send({ error: 'not_found' });
    }
    codeAttempts.delete(code);
    return { token: signToken('reporter', r.rows[0].id, 30 * 60_000) };
  });

  async function reporter(req: FastifyRequest) {
    const id = readToken('reporter', bearer(req));
    if (!id) return null;
    const r = await q('SELECT * FROM reports WHERE id=$1', [id]);
    return r.rows[0] ?? null;
  }

  app.get('/api/me/report', async (req, reply) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    const msgs = await q(
      `SELECT m.id, m.author, m.kind, m.status, m.ct_reporter, m.created_at,
              (SELECT count(*)::int FROM report_files f WHERE f.message_id=m.id) AS files
         FROM report_messages m WHERE report_id=$1 ORDER BY created_at`,
      [rep.id],
    );
    const files = await q<{ n: number }>('SELECT count(*)::int n FROM report_files WHERE report_id=$1 AND message_id IS NULL', [rep.id]);
    const sub = await q('SELECT 1 FROM tg_subscriptions WHERE report_id=$1', [rep.id]);
    return {
      code: rep.code,
      status: rep.status,
      category: rep.category,
      sphere: rep.sphere,
      region: rep.region,
      anonymity: rep.anonymity,
      createdAt: rep.created_at,
      transferred: rep.transfer_agency ? { agency: rep.transfer_agency, date: rep.transfer_date } : null,
      files: files.rows[0].n,
      messages: msgs.rows,
      telegram: Boolean(sub.rowCount),
      canWrite: !FINAL_STATUSES.includes(rep.status),
    };
  });

  const MsgIn = z.object({ ctOrg: ct(40_000), ctReporter: ct(40_000) });
  app.post('/api/me/messages', { bodyLimit: 100_000 }, async (req, reply) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    if (FINAL_STATUSES.includes(rep.status)) return reply.code(409).send({ error: 'closed' });
    if (!hit(clientKey(req.ip, 'msg'), 30, 3600_000)) return reply.code(429).send({ error: 'rate_limited' });
    const p = MsgIn.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    const m = await q<{ id: string }>(
      `INSERT INTO report_messages(report_id, author, ct_org, ct_reporter) VALUES ($1,'reporter',$2,$3) RETURNING id`,
      [rep.id, p.data.ctOrg, p.data.ctReporter],
    );
    // если ждали уточнений — возвращаем на проверку
    if (rep.status === 'need_info') await q(`UPDATE reports SET status='in_review', updated_at=now() WHERE id=$1`, [rep.id]);
    else await q('UPDATE reports SET updated_at=now() WHERE id=$1', [rep.id]);
    return { messageId: m.rows[0].id, uploadToken: signToken('msgupload', `${rep.id}:${m.rows[0].id}`, 15 * 60_000) };
  });

  app.post('/api/me/files', async (req, reply) => {
    const v = readToken('msgupload', req.headers['x-upload-token'] as string | undefined);
    if (!v) return reply.code(401).send({ error: 'unauthorized' });
    const [reportId, messageId] = v.split(':');
    const r = await acceptFile(req, reportId, messageId, 5);
    return reply.code(r.status).send(r);
  });

  // Смена режима только в сторону меньшей анонимности (ТЗ 4.3)
  const ContactIn = z.object({ anonymity: z.enum(['confidential', 'open']), contactCt: ct(10_000) });
  app.post('/api/me/contact', async (req, reply) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    const p = ContactIn.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    const order = { anonymous: 0, confidential: 1, open: 2 } as const;
    if (order[p.data.anonymity] <= order[rep.anonymity as keyof typeof order]) return reply.code(409).send({ error: 'only_less_anonymous' });
    await tx(async (c) => {
      await c.query('UPDATE reports SET anonymity=$2, updated_at=now() WHERE id=$1', [rep.id, p.data.anonymity]);
      await c.query(
        `INSERT INTO report_contacts(report_id, contact_ct) VALUES ($1,$2) ON CONFLICT (report_id) DO UPDATE SET contact_ct=EXCLUDED.contact_ct`,
        [rep.id, p.data.contactCt],
      );
    });
    return { ok: true };
  });

  // Удаление обращения самим заявителем (ТЗ 6.4) — каскадом удаляются файлы, чат, контакты, подписка
  app.post('/api/me/delete', async (req, reply) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    await q('DELETE FROM reports WHERE id=$1', [rep.id]);
    return { ok: true };
  });

  const TgIn = z.object({ initData: z.string().max(4096), enable: z.boolean() });
  app.post('/api/me/telegram', async (req, reply) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    const p = TgIn.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    if (!p.data.enable) {
      await q('DELETE FROM tg_subscriptions WHERE report_id=$1', [rep.id]);
      return { ok: true };
    }
    const v = verifyInitData(p.data.initData);
    if (!v) return reply.code(400).send({ error: 'invalid_init_data' });
    await q(
      `INSERT INTO tg_subscriptions(report_id, chat_ct) VALUES ($1,$2) ON CONFLICT (report_id) DO UPDATE SET chat_ct=EXCLUDED.chat_ct`,
      [rep.id, seal(String(v.chatId))],
    );
    return { ok: true };
  });

  // Публичная статистика: группы меньше 5 обращений скрываются (k-анонимность)
  app.get('/api/stats/public', async () => {
    const K = 5;
    const agg = async (col: string) =>
      (await q<{ key: string; n: number }>(`SELECT ${col} AS key, count(*)::int n FROM reports GROUP BY ${col} ORDER BY n DESC`)).rows
        .map((r) => (r.n >= K ? r : { key: r.key, n: null }));
    const total = (await q<{ n: number }>('SELECT count(*)::int n FROM reports')).rows[0].n;
    const transferred = (await q<{ n: number }>(`SELECT count(*)::int n FROM reports WHERE status IN ('transferred','resolved')`)).rows[0].n;
    const resp = (await q<{ h: number | null }>(
      `SELECT round(avg(extract(epoch FROM first_response_at - created_at))/3600)::int h FROM reports WHERE first_response_at IS NOT NULL`,
    )).rows[0].h;
    // регион × сфера: показываем только ячейки от K обращений, остальное — null
    const cells = (await q<{ region: string; sphere: string; n: number }>(
      'SELECT region, sphere, count(*)::int n FROM reports GROUP BY region, sphere',
    )).rows;
    const byRegionSphere: Record<string, { key: string; n: number | null }[]> = {};
    for (const c of cells) (byRegionSphere[c.region] ??= []).push({ key: c.sphere, n: c.n >= K ? c.n : null });
    for (const r of Object.keys(byRegionSphere)) {
      const list = byRegionSphere[r].sort((x, y) => (y.n ?? 0) - (x.n ?? 0));
      // вторичное подавление: одну скрытую ячейку можно вычислить вычитанием из итога региона
      if (list.filter((x) => x.n === null).length === 1) {
        const smallest = [...list].reverse().find((x) => x.n !== null);
        if (smallest) smallest.n = null;
      }
    }
    return {
      total, transferred, avgFirstResponseHours: total >= K ? resp : null,
      byCategory: await agg('category'), byRegion: await agg('region'), bySphere: await agg('sphere'), byStatus: await agg('status'),
      byRegionSphere, k: K,
    };
  });
}
