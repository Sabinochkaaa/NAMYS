import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { generateSecret, generateURI, verify as totpVerify } from 'otplib';
import { q, tx } from '../db.js';
import { config } from '../config.js';
import { audit, verifyChain, type Actor } from '../lib/audit.js';
import { randomToken, seal, sha256, unseal, safeEqual } from '../lib/secrets.js';
import { isValidPublicKey } from '../lib/envelope.js';
import { notifyReporter } from '../lib/telegram.js';
import { storage } from '../lib/storage.js';
import { FINAL_STATUSES, STATUSES, TAGS } from '../constants.js';

const COOKIE = 'namys_staff';
const B64 = /^[A-Za-z0-9+/=]+$/;
const ct = (max: number) => z.string().min(40).max(max).regex(B64);
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

interface Staff extends Actor { email: string; role: 'admin' | 'moderator' | 'lawyer'; totp_enabled: boolean }
declare module 'fastify' {
  interface FastifyRequest { staff?: Staff; staffStage?: 'password' | 'full'; staffToken?: string }
}

/** Одноразовый токен первичной настройки — печатается в лог сервера при старте, пока нет ни одного сотрудника. */
export const setupToken = randomToken(18);

function ipAllowed(ip: string) {
  if (!config.adminAllowlist.length) return true;
  return config.adminAllowlist.some((p) => ip === p || (p.endsWith('*') && ip.startsWith(p.slice(0, -1))));
}

async function createSession(reply: FastifyReply, userId: string, stage: 'password' | 'full') {
  const token = randomToken();
  await q('INSERT INTO staff_sessions(token_hash, user_id, stage) VALUES ($1,$2,$3)', [sha256(token), userId, stage]);
  reply.setCookie(COOKIE, token, {
    httpOnly: true, secure: config.isProd, sameSite: 'strict', path: '/api/admin', maxAge: 12 * 3600,
  });
}

async function loadSession(req: FastifyRequest) {
  const token = req.cookies[COOKIE];
  if (!token) return;
  const r = await q(
    `SELECT s.stage, s.last_seen, u.id, u.email, u.display_name, u.role, u.totp_enabled, u.is_active
       FROM staff_sessions s JOIN staff_users u ON u.id=s.user_id WHERE s.token_hash=$1`,
    [sha256(token)],
  );
  const s = r.rows[0];
  if (!s || !s.is_active) return;
  if (Date.now() - new Date(s.last_seen).getTime() > config.staffIdleMinutes * 60_000) {
    await q('DELETE FROM staff_sessions WHERE token_hash=$1', [sha256(token)]);
    return;
  }
  await q('UPDATE staff_sessions SET last_seen=now() WHERE token_hash=$1', [sha256(token)]);
  req.staff = { id: s.id, email: s.email, display_name: s.display_name, role: s.role, totp_enabled: s.totp_enabled };
  req.staffStage = s.stage;
  req.staffToken = token;
}

function requireFull(roles?: Staff['role'][]) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.staff || req.staffStage !== 'full') return reply.code(401).send({ error: 'unauthorized' });
    if (roles && !roles.includes(req.staff.role)) return reply.code(403).send({ error: 'forbidden' });
  };
}

async function canSee(staff: Staff, reportId: string) {
  if (staff.role !== 'moderator') return true;
  const r = await q('SELECT assignee_id FROM reports WHERE id=$1', [reportId]);
  return r.rowCount && (r.rows[0].assignee_id === null || r.rows[0].assignee_id === staff.id);
}

export async function adminRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/admin')) return;
    if (!ipAllowed(req.ip)) return reply.code(404).send({ error: 'not_found' });
    // CSRF: SameSite=Strict + обязательный заголовок на изменяющих запросах
    if (req.method !== 'GET' && req.headers['x-namys'] !== '1') return reply.code(403).send({ error: 'csrf' });
    await loadSession(req);
  });

  // ---------- первичная настройка ----------
  app.get('/api/admin/bootstrap', async () => {
    const users = (await q<{ n: number }>('SELECT count(*)::int n FROM staff_users')).rows[0].n;
    const keys = (await q<{ n: number }>('SELECT count(*)::int n FROM org_keys')).rows[0].n;
    return { needsSetup: users === 0, needsKeys: keys < 2 };
  });

  const SetupIn = z.object({ setupToken: z.string(), email: z.email().max(200), name: z.string().min(2).max(80), password: z.string().min(12).max(200) });
  app.post('/api/admin/setup', async (req, reply) => {
    const p = SetupIn.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    if (!safeEqual(p.data.setupToken, setupToken)) return reply.code(403).send({ error: 'bad_setup_token' });
    const id = await tx(async (c) => {
      const n = (await c.query<{ n: number }>('SELECT count(*)::int n FROM staff_users')).rows[0].n;
      if (n > 0) return null;
      const r = await c.query<{ id: string }>(
        `INSERT INTO staff_users(email, display_name, role, password_hash) VALUES ($1,$2,'admin',$3) RETURNING id`,
        [p.data.email.toLowerCase(), p.data.name, await argonHash(p.data.password, ARGON)],
      );
      return r.rows[0].id;
    });
    if (!id) return reply.code(409).send({ error: 'already_setup' });
    await audit({ id, display_name: p.data.name }, 'staff.setup');
    await createSession(reply, id, 'password');
    return { ok: true };
  });

  // ---------- вход: пароль → TOTP ----------
  const LoginIn = z.object({ email: z.string().max(200), password: z.string().max(200) });
  app.post('/api/admin/login', async (req, reply) => {
    const p = LoginIn.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    const r = await q('SELECT * FROM staff_users WHERE email=$1 AND is_active', [p.data.email.toLowerCase()]);
    const u = r.rows[0];
    if (u?.locked_until && new Date(u.locked_until) > new Date()) return reply.code(429).send({ error: 'locked' });
    const ok = u?.password_hash ? await argonVerify(u.password_hash, p.data.password) : (await argonHash(p.data.password, ARGON), false);
    if (!ok) {
      if (u) {
        await q(
          `UPDATE staff_users SET failed_logins=failed_logins+1,
             locked_until = CASE WHEN failed_logins+1>=5 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=$1`,
          [u.id],
        );
        await audit({ id: u.id, display_name: u.display_name }, 'staff.login_failed');
      }
      return reply.code(401).send({ error: 'bad_credentials' });
    }
    await q('UPDATE staff_users SET failed_logins=0, locked_until=NULL WHERE id=$1', [u.id]);
    await createSession(reply, u.id, 'password');
    return { needEnroll: !u.totp_enabled };
  });

  app.post('/api/admin/totp/enroll', async (req, reply) => {
    if (!req.staff || req.staffStage !== 'password') return reply.code(401).send({ error: 'unauthorized' });
    if (req.staff.totp_enabled) return reply.code(409).send({ error: 'already_enabled' });
    const secret = generateSecret();
    await q('UPDATE staff_users SET totp_secret=$2 WHERE id=$1', [req.staff.id, seal(secret)]);
    return { secret, otpauth: generateURI({ issuer: 'NAMYS', label: req.staff.email, secret }) };
  });

  const TotpIn = z.object({ token: z.string().regex(/^\d{6}$/) });
  app.post('/api/admin/totp/verify', async (req, reply) => {
    if (!req.staff || req.staffStage !== 'password') return reply.code(401).send({ error: 'unauthorized' });
    const p = TotpIn.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    const u = (await q('SELECT totp_secret FROM staff_users WHERE id=$1', [req.staff.id])).rows[0];
    if (!u?.totp_secret) return reply.code(400).send({ error: 'not_enrolled' });
    const res = await totpVerify({ secret: unseal(u.totp_secret), token: p.data.token, epochTolerance: 30 });
    if (!res.valid) {
      await audit(req.staff, 'staff.totp_failed');
      return reply.code(401).send({ error: 'bad_code' });
    }
    await q('UPDATE staff_users SET totp_enabled=true WHERE id=$1', [req.staff.id]);
    await q(`UPDATE staff_sessions SET stage='full' WHERE token_hash=$1`, [sha256(req.staffToken!)]);
    await audit(req.staff, 'staff.login');
    return { ok: true };
  });

  const InviteAcceptIn = z.object({ invite: z.string().max(100), password: z.string().min(12).max(200) });
  app.post('/api/admin/invite/accept', async (req, reply) => {
    const p = InviteAcceptIn.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    const r = await q(`SELECT id, display_name FROM staff_users WHERE invite_hash=$1 AND invite_expires>now() AND is_active`, [sha256(p.data.invite)]);
    if (!r.rowCount) return reply.code(404).send({ error: 'invite_invalid' });
    const u = r.rows[0];
    await q(`UPDATE staff_users SET password_hash=$2, invite_hash=NULL, invite_expires=NULL, totp_enabled=false WHERE id=$1`, [u.id, await argonHash(p.data.password, ARGON)]);
    await audit({ id: u.id, display_name: u.display_name }, 'staff.invite_accepted');
    await createSession(reply, u.id, 'password');
    return { needEnroll: true };
  });

  app.post('/api/admin/logout', async (req, reply) => {
    if (req.staffToken) await q('DELETE FROM staff_sessions WHERE token_hash=$1', [sha256(req.staffToken)]);
    reply.clearCookie(COOKIE, { path: '/api/admin' });
    if (req.staff) await audit(req.staff, 'staff.logout');
    return { ok: true };
  });

  app.get('/api/admin/me', async (req) => ({
    staff: req.staff ? { id: req.staff.id, name: req.staff.display_name, email: req.staff.email, role: req.staff.role } : null,
    stage: req.staffStage ?? null,
    idleMinutes: config.staffIdleMinutes,
  }));

  // ---------- ключи организации ----------
  app.get('/api/admin/keys', { preHandler: requireFull() }, async (req) => {
    const purposes = req.staff!.role === 'moderator' ? ['reports'] : ['reports', 'contacts'];
    const r = await q('SELECT purpose, public_key, enc_private_key, kdf_salt, kdf_nonce, kdf_ops, kdf_mem FROM org_keys WHERE purpose = ANY($1)', [purposes]);
    return { keys: r.rows };
  });

  const KeyIn = z.object({
    purpose: z.enum(['reports', 'contacts']),
    publicKey: z.string().regex(B64), encPrivateKey: z.string().regex(B64).max(500),
    kdfSalt: z.string().regex(B64).max(100), kdfNonce: z.string().regex(B64).max(100),
    kdfOps: z.number().int().min(2).max(10), kdfMem: z.number().int().min(64 * 1024 * 1024).max(1024 * 1024 * 1024),
  });
  app.post('/api/admin/keys', { preHandler: requireFull(['admin']) }, async (req, reply) => {
    const p = z.array(KeyIn).min(1).max(2).safeParse(req.body);
    if (!p.success || !p.data.every((k) => isValidPublicKey(k.publicKey))) return reply.code(400).send({ error: 'invalid' });
    for (const k of p.data) {
      const r = await q(
        `INSERT INTO org_keys(purpose, public_key, enc_private_key, kdf_salt, kdf_nonce, kdf_ops, kdf_mem)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (purpose) DO NOTHING`,
        [k.purpose, k.publicKey, k.encPrivateKey, k.kdfSalt, k.kdfNonce, k.kdfOps, k.kdfMem],
      );
      if (r.rowCount) await audit(req.staff!, 'keys.created', null, { purpose: k.purpose });
    }
    return { ok: true };
  });

  // Смена пароля ключа: публичный ключ должен совпасть — меняется только обёртка приватного
  app.post('/api/admin/keys/rewrap', { preHandler: requireFull(['admin']) }, async (req, reply) => {
    const p = KeyIn.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    const k = p.data;
    const r = await q(
      `UPDATE org_keys SET enc_private_key=$3, kdf_salt=$4, kdf_nonce=$5, kdf_ops=$6, kdf_mem=$7
        WHERE purpose=$1 AND public_key=$2`,
      [k.purpose, k.publicKey, k.encPrivateKey, k.kdfSalt, k.kdfNonce, k.kdfOps, k.kdfMem],
    );
    if (!r.rowCount) return reply.code(409).send({ error: 'key_mismatch' });
    await audit(req.staff!, 'keys.passphrase_changed', null, { purpose: k.purpose });
    return { ok: true };
  });

  // ---------- обращения ----------
  app.get('/api/admin/reports', { preHandler: requireFull() }, async (req) => {
    const s = req.staff!;
    const r = await q(
      `SELECT r.id, r.code, r.category, r.sphere, r.region, r.event_period, r.anonymity, r.lang, r.body_ct, r.status, r.tags,
              r.assignee_id, u.display_name AS assignee_name, r.created_at, r.updated_at, r.first_response_at,
              (SELECT count(*)::int FROM report_files f WHERE f.report_id=r.id) AS files,
              (SELECT max(created_at) FROM report_messages m WHERE m.report_id=r.id AND m.author='reporter') AS last_reporter_msg
         FROM reports r LEFT JOIN staff_users u ON u.id=r.assignee_id
        WHERE ($1::text <> 'moderator' OR r.assignee_id IS NULL OR r.assignee_id=$2)
        ORDER BY r.created_at DESC LIMIT 1000`,
      [s.role, s.id],
    );
    return { reports: r.rows };
  });

  app.get('/api/admin/reports/:id', { preHandler: requireFull() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!z.uuid().safeParse(id).success || !(await canSee(req.staff!, id))) return reply.code(404).send({ error: 'not_found' });
    const r = await q(
      `SELECT r.*, u.display_name AS assignee_name FROM reports r LEFT JOIN staff_users u ON u.id=r.assignee_id WHERE r.id=$1`, [id]);
    if (!r.rowCount) return reply.code(404).send({ error: 'not_found' });
    const { auth_hash: _a, ...report } = r.rows[0];
    const messages = await q(
      `SELECT m.id, m.author, m.kind, m.status, m.ct_org, m.created_at, u.display_name AS staff_name
         FROM report_messages m LEFT JOIN staff_users u ON u.id=m.staff_id WHERE report_id=$1 ORDER BY created_at`, [id]);
    const notes = await q(
      `SELECT n.id, n.ct_org, n.created_at, u.display_name AS staff_name FROM report_notes n LEFT JOIN staff_users u ON u.id=n.staff_id
        WHERE report_id=$1 ORDER BY created_at`, [id]);
    const files = await q(
      `SELECT id, message_id, kind, mime, size_bytes, name_ct, scan_status, created_at FROM report_files WHERE report_id=$1 ORDER BY created_at`, [id]);
    let contactCt: string | null = null;
    if (req.staff!.role !== 'moderator') {
      const c = await q('SELECT contact_ct FROM report_contacts WHERE report_id=$1', [id]);
      contactCt = c.rows[0]?.contact_ct ?? null;
      if (contactCt) await audit(req.staff!, 'report.contacts_viewed', id);
    }
    await audit(req.staff!, 'report.opened', id);
    return { report, messages: messages.rows, notes: notes.rows, files: files.rows, contactCt, hasContact: report.anonymity !== 'anonymous' };
  });

  const StatusIn = z.object({ status: z.enum(STATUSES), ctOrg: ct(40_000), ctReporter: ct(40_000) });
  app.post('/api/admin/reports/:id/status', { preHandler: requireFull() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = StatusIn.safeParse(req.body);
    if (!p.success || !(await canSee(req.staff!, id))) return reply.code(400).send({ error: 'invalid' });
    const rep = await tx(async (c) => {
      const cur = await c.query('SELECT status, lang FROM reports WHERE id=$1 FOR UPDATE', [id]);
      if (!cur.rowCount) return null;
      await c.query(
        `UPDATE reports SET status=$2, updated_at=now(),
           first_response_at = COALESCE(first_response_at, now()),
           closed_at = CASE WHEN $2 = ANY($3::text[]) THEN now() ELSE NULL END,
           assignee_id = COALESCE(assignee_id, $4)
         WHERE id=$1`,
        [id, p.data.status, FINAL_STATUSES, req.staff!.id],
      );
      await c.query(
        `INSERT INTO report_messages(report_id, author, kind, status, ct_org, ct_reporter, staff_id) VALUES ($1,'staff','status',$2,$3,$4,$5)`,
        [id, p.data.status, p.data.ctOrg, p.data.ctReporter, req.staff!.id],
      );
      if (FINAL_STATUSES.includes(p.data.status)) await c.query('DELETE FROM tg_subscriptions WHERE report_id=$1', [id]);
      return cur.rows[0];
    });
    if (!rep) return reply.code(404).send({ error: 'not_found' });
    await audit(req.staff!, 'report.status_changed', id, { from: rep.status, to: p.data.status });
    if (!FINAL_STATUSES.includes(p.data.status)) await notifyReporter(id, rep.lang);
    return { ok: true };
  });

  const MsgIn = z.object({ ctOrg: ct(40_000), ctReporter: ct(40_000) });
  app.post('/api/admin/reports/:id/messages', { preHandler: requireFull() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = MsgIn.safeParse(req.body);
    if (!p.success || !(await canSee(req.staff!, id))) return reply.code(400).send({ error: 'invalid' });
    const rep = (await q('SELECT lang FROM reports WHERE id=$1', [id])).rows[0];
    if (!rep) return reply.code(404).send({ error: 'not_found' });
    await q(`INSERT INTO report_messages(report_id, author, ct_org, ct_reporter, staff_id) VALUES ($1,'staff',$2,$3,$4)`,
      [id, p.data.ctOrg, p.data.ctReporter, req.staff!.id]);
    await q('UPDATE reports SET updated_at=now(), first_response_at=COALESCE(first_response_at, now()), assignee_id=COALESCE(assignee_id,$2) WHERE id=$1', [id, req.staff!.id]);
    await audit(req.staff!, 'report.message_sent', id);
    await notifyReporter(id, rep.lang);
    return { ok: true };
  });

  app.post('/api/admin/reports/:id/notes', { preHandler: requireFull() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = z.object({ ctOrg: ct(40_000) }).safeParse(req.body);
    if (!p.success || !(await canSee(req.staff!, id))) return reply.code(400).send({ error: 'invalid' });
    await q('INSERT INTO report_notes(report_id, staff_id, ct_org) VALUES ($1,$2,$3)', [id, req.staff!.id, p.data.ctOrg]);
    await audit(req.staff!, 'report.note_added', id);
    return { ok: true };
  });

  app.post('/api/admin/reports/:id/tags', { preHandler: requireFull() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = z.object({ tags: z.array(z.enum(TAGS)).max(4) }).safeParse(req.body);
    if (!p.success || !(await canSee(req.staff!, id))) return reply.code(400).send({ error: 'invalid' });
    await q('UPDATE reports SET tags=$2, updated_at=now() WHERE id=$1', [id, [...new Set(p.data.tags)]]);
    await audit(req.staff!, 'report.tags_changed', id, { tags: p.data.tags.join(',') });
    return { ok: true };
  });

  app.post('/api/admin/reports/:id/assign', { preHandler: requireFull() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = z.object({ userId: z.uuid().nullable() }).safeParse(req.body);
    if (!p.success || !(await canSee(req.staff!, id))) return reply.code(400).send({ error: 'invalid' });
    // модератор может взять обращение только себе
    if (req.staff!.role === 'moderator' && p.data.userId !== req.staff!.id) return reply.code(403).send({ error: 'forbidden' });
    await q('UPDATE reports SET assignee_id=$2, updated_at=now() WHERE id=$1', [id, p.data.userId]);
    await audit(req.staff!, 'report.assigned', id, { to: p.data.userId ?? 'none' });
    return { ok: true };
  });

  app.post('/api/admin/reports/:id/transfer', { preHandler: requireFull(['admin', 'lawyer']) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = z.object({ agency: z.string().min(2).max(200), ref: z.string().max(100), date: z.iso.date() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    await q('UPDATE reports SET transfer_agency=$2, transfer_ref=$3, transfer_date=$4, updated_at=now() WHERE id=$1', [id, p.data.agency, p.data.ref, p.data.date]);
    await audit(req.staff!, 'report.transferred', id, { agency: p.data.agency, ref: p.data.ref });
    return { ok: true };
  });

  app.post('/api/admin/reports/:id/export', { preHandler: requireFull(['admin', 'lawyer']) }, async (req) => {
    const { id } = req.params as { id: string };
    await audit(req.staff!, 'report.package_prepared', id);
    return { ok: true };
  });

  app.delete('/api/admin/reports/:id', { preHandler: requireFull(['admin']) }, async (req) => {
    const { id } = req.params as { id: string };
    await audit(req.staff!, 'report.deleted', id);
    await q('DELETE FROM reports WHERE id=$1', [id]);
    return { ok: true };
  });

  // Файл отдаётся зашифрованным; расшифровка — в браузере. Каждое открытие пишется в журнал.
  app.get('/api/admin/files/:id', { preHandler: requireFull() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!z.uuid().safeParse(id).success) return reply.code(404).send({ error: 'not_found' });
    const f = await q(`SELECT report_id, mime, key_sealed, iv FROM report_files WHERE id=$1`, [id]);
    if (!f.rowCount || !(await canSee(req.staff!, f.rows[0].report_id))) return reply.code(404).send({ error: 'not_found' });
    const data = await storage.get(id);
    if (!data) return reply.code(404).send({ error: 'not_found' });
    await audit(req.staff!, 'file.viewed', f.rows[0].report_id, { file: id });
    reply.header('x-key-sealed', f.rows[0].key_sealed).header('x-iv', f.rows[0].iv).header('x-mime', f.rows[0].mime)
      .header('cache-control', 'no-store').type('application/octet-stream');
    return reply.send(data);
  });

  // ---------- сотрудники ----------
  app.get('/api/admin/staff', { preHandler: requireFull() }, async () => {
    const r = await q(`SELECT id, display_name, role, email, is_active, totp_enabled, (invite_hash IS NOT NULL) AS invited, created_at
                         FROM staff_users ORDER BY created_at`);
    return { staff: r.rows };
  });

  const InviteIn = z.object({ email: z.email().max(200), name: z.string().min(2).max(80), role: z.enum(['admin', 'moderator', 'lawyer']) });
  app.post('/api/admin/staff', { preHandler: requireFull(['admin']) }, async (req, reply) => {
    const p = InviteIn.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    const invite = randomToken(24);
    try {
      await q(`INSERT INTO staff_users(email, display_name, role, invite_hash, invite_expires) VALUES ($1,$2,$3,$4, now()+interval '72 hours')`,
        [p.data.email.toLowerCase(), p.data.name, p.data.role, sha256(invite)]);
    } catch (e: any) {
      if (e?.code === '23505') return reply.code(409).send({ error: 'exists' });
      throw e;
    }
    await audit(req.staff!, 'staff.invited', null, { email: p.data.email, role: p.data.role });
    return { inviteUrl: `${config.publicUrl}/admin/invite#${invite}` };
  });

  app.post('/api/admin/staff/:id', { preHandler: requireFull(['admin']) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = z.object({ isActive: z.boolean().optional(), role: z.enum(['admin', 'moderator', 'lawyer']).optional(), resetTotp: z.boolean().optional() }).safeParse(req.body);
    if (!p.success || id === req.staff!.id) return reply.code(400).send({ error: 'invalid' });
    if (p.data.isActive !== undefined) await q('UPDATE staff_users SET is_active=$2 WHERE id=$1', [id, p.data.isActive]);
    if (p.data.role) await q('UPDATE staff_users SET role=$2 WHERE id=$1', [id, p.data.role]);
    if (p.data.resetTotp) await q('UPDATE staff_users SET totp_enabled=false, totp_secret=NULL WHERE id=$1', [id]);
    if (p.data.isActive === false || p.data.resetTotp) await q('DELETE FROM staff_sessions WHERE user_id=$1', [id]);
    await audit(req.staff!, 'staff.updated', null, { user: id, ...p.data });
    return { ok: true };
  });

  // ---------- шаблоны, журнал, статистика ----------
  app.get('/api/admin/templates', { preHandler: requireFull() }, async () => ({
    templates: (await q('SELECT id, title, body_ru, body_kk FROM reply_templates ORDER BY created_at')).rows,
  }));
  app.post('/api/admin/templates', { preHandler: requireFull(['admin']) }, async (req, reply) => {
    const p = z.object({ title: z.string().min(2).max(80), bodyRu: z.string().min(2).max(4000), bodyKk: z.string().min(2).max(4000) }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    await q('INSERT INTO reply_templates(title, body_ru, body_kk) VALUES ($1,$2,$3)', [p.data.title, p.data.bodyRu, p.data.bodyKk]);
    await audit(req.staff!, 'template.created', null, { title: p.data.title });
    return { ok: true };
  });
  app.delete('/api/admin/templates/:id', { preHandler: requireFull(['admin']) }, async (req) => {
    const { id } = req.params as { id: string };
    await q('DELETE FROM reply_templates WHERE id=$1', [id]);
    await audit(req.staff!, 'template.deleted', null, { id });
    return { ok: true };
  });

  app.get('/api/admin/audit', { preHandler: requireFull(['admin']) }, async () => {
    const all = await q('SELECT * FROM audit_log ORDER BY id');
    const intact = verifyChain(all.rows);
    return { intact, entries: all.rows.slice(-500).reverse().map(({ prev_hash: _p, ...e }) => e) };
  });

  app.get('/api/admin/stats', { preHandler: requireFull() }, async () => {
    const by = async (col: string) => (await q(`SELECT ${col} AS key, count(*)::int n FROM reports GROUP BY ${col} ORDER BY n DESC`)).rows;
    const avg = (await q(
      `SELECT round(avg(extract(epoch FROM first_response_at - created_at))/3600)::int AS first_h,
              round(avg(extract(epoch FROM closed_at - created_at))/86400)::int AS close_d,
              count(*) FILTER (WHERE first_response_at IS NULL AND created_at < now() - interval '3 days')::int AS overdue
         FROM reports`)).rows[0];
    const weekly = (await q(
      `SELECT to_char(date_trunc('week', created_at), 'YYYY-MM-DD') AS week, count(*)::int n FROM reports
        WHERE created_at > now() - interval '12 weeks' GROUP BY 1 ORDER BY 1`)).rows;
    return { byCategory: await by('category'), byRegion: await by('region'), byStatus: await by('status'), ...avg, weekly };
  });
}
