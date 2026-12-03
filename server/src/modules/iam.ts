import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { generateSecret, generateURI, verify as totpVerify } from 'otplib';
import { q, tx } from '../db.js';
import { config } from '../config.js';
import { audit, type Actor } from '../lib/audit.js';
import { randomToken, seal, sha256, unseal, safeEqual } from '../lib/secrets.js';
import { isValidPublicKey } from '../lib/envelope.js';
import { route } from '../lib/openapi.js';
import { can, PERMISSIONS, ROLES, type Permission, type Role } from '../constants.js';
import { ARGON, B64, STAFF, uuid } from './common.js';

/*
 * Identity & Access (ТЗ v2.0, п. 3, 15): индивидуальные учётные записи, пароль + TOTP,
 * idle-таймаут, step-up для критичных действий, RBAC + проверка назначения на конкретное дело.
 */
const COOKIE = 'namys_staff';
const STEPUP_MS = 5 * 60_000;

export interface Staff extends Actor { email: string; role: Role; totp_enabled: boolean }
declare module 'fastify' {
  interface FastifyRequest { staff?: Staff; staffStage?: 'password' | 'full'; staffToken?: string; stepupAt?: Date | null }
}

/** Одноразовый токен первичной настройки — печатается в лог сервера, пока нет ни одного сотрудника. */
export const setupToken = randomToken(18);

function ipAllowed(ip: string) {
  if (!config.adminAllowlist.length) return true;
  return config.adminAllowlist.some((p) => ip === p || (p.endsWith('*') && ip.startsWith(p.slice(0, -1))));
}

async function createSession(reply: FastifyReply, userId: string, stage: 'password' | 'full') {
  const token = randomToken();
  await q('INSERT INTO staff_sessions(token_hash, user_id, stage) VALUES ($1,$2,$3)', [sha256(token), userId, stage]);
  reply.setCookie(COOKIE, token, {
    httpOnly: true, secure: config.isProd, sameSite: 'strict', path: STAFF, maxAge: 12 * 3600,
  });
}

async function loadSession(req: FastifyRequest) {
  const token = req.cookies[COOKIE];
  if (!token) return;
  const r = await q(
    `SELECT s.stage, s.last_seen, s.stepup_at, u.id, u.email, u.display_name, u.role, u.totp_enabled, u.is_active
       FROM staff_sessions s JOIN staff_users u ON u.id=s.user_id WHERE s.token_hash=$1`,
    [sha256(token)],
  );
  const s = r.rows[0];
  if (!s || !s.is_active) return;
  if (Date.now() - new Date(s.last_seen).getTime() > config.staffIdleMinutes * 60_000) {
    await q('DELETE FROM staff_sessions WHERE token_hash=$1', [sha256(token)]);
    req.staffStage = undefined;
    return;
  }
  await q('UPDATE staff_sessions SET last_seen=now() WHERE token_hash=$1', [sha256(token)]);
  req.staff = { id: s.id, email: s.email, display_name: s.display_name, role: s.role, totp_enabled: s.totp_enabled };
  req.staffStage = s.stage;
  req.staffToken = token;
  req.stepupAt = s.stepup_at;
}

/** Полная сессия (пароль + второй фактор). Возвращает false и отвечает 401, если её нет. */
export async function requireFull(req: FastifyRequest, reply: FastifyReply) {
  if (!req.staff || req.staffStage !== 'full') { reply.code(401).send({ error: 'unauthorized' }); return false; }
  return true;
}
export async function requirePerm(req: FastifyRequest, reply: FastifyReply, p: Permission) {
  if (!(await requireFull(req, reply))) return false;
  if (!can(req.staff!.role, p)) { reply.code(403).send({ error: 'forbidden' }); return false; }
  return true;
}
/** Step-up: повторный ввод TOTP не старше 5 минут для передачи, раскрытия контактов, удаления, ключей */
export function requireStepUp(req: FastifyRequest, reply: FastifyReply) {
  if (!req.stepupAt || Date.now() - new Date(req.stepupAt).getTime() > STEPUP_MS) { reply.code(403).send({ error: 'step_up_required' }); return false; }
  return true;
}
/**
 * Доступ к содержимому дела: право роли И назначение именно этому сотруднику.
 * При отсутствии доступа отвечаем 404 — существование дела не раскрывается (защита от IDOR/BOLA).
 */
export async function caseAccess(req: FastifyRequest, reply: FastifyReply, reportId: string, p: Permission) {
  if (!(await requirePerm(req, reply, p))) return null;
  if (!uuid.safeParse(reportId).success) { reply.code(404).send({ error: 'not_found' }); return null; }
  const r = await q('SELECT * FROM reports WHERE id=$1', [reportId]);
  const rep = r.rows[0];
  if (!rep || rep.assignee_id !== req.staff!.id) { reply.code(404).send({ error: 'not_found' }); return null; }
  return rep;
}

async function checkTotp(userId: string, token: string) {
  const u = (await q('SELECT totp_secret FROM staff_users WHERE id=$1', [userId])).rows[0];
  if (!u?.totp_secret) return false;
  let secret: string;
  try { secret = unseal(u.totp_secret); } catch { throw Object.assign(new Error('totp_unreadable'), { statusCode: 409, code: 'totp_unreadable' }); }
  return (await totpVerify({ secret, token, epochTolerance: 30 })).valid;
}

/** Хук сессии сотрудника регистрируется на корневом экземпляре, чтобы действовать во всех модулях */
export function staffSessionHook(app: FastifyInstance) {
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith(STAFF)) return;
    if (!ipAllowed(req.ip)) return reply.code(404).send({ error: 'not_found' });
    // CSRF: SameSite=Strict + обязательный нестандартный заголовок на изменяющих запросах
    if (req.method !== 'GET' && req.headers['x-namys'] !== '1') return reply.code(403).send({ error: 'csrf' });
    await loadSession(req);
  });
}

export async function iamRoutes(app: FastifyInstance) {

  // ---------- первичная настройка ----------
  route(app, { method: 'GET', url: `${STAFF}/bootstrap`, tag: 'Сотрудники: вход', summary: 'Нужна ли первичная настройка', auth: 'none' }, async () => {
    const users = (await q<{ n: number }>('SELECT count(*)::int n FROM staff_users')).rows[0].n;
    const keys = (await q<{ n: number }>('SELECT count(*)::int n FROM org_keys')).rows[0].n;
    return { needsSetup: users === 0, needsKeys: keys < 2, separateOrigin: Boolean(config.adminHost), env: config.appEnv };
  });

  const SetupIn = z.object({ setupToken: z.string().max(100), email: z.email().max(200), name: z.string().min(2).max(80), password: z.string().min(12).max(200) });
  route(app, { method: 'POST', url: `${STAFF}/setup`, tag: 'Сотрудники: вход', summary: 'Создать первого администратора (токен из лога сервера)', auth: 'none', body: SetupIn }, async (req, reply, b) => {
    if (!safeEqual(b.setupToken, setupToken)) return reply.code(403).send({ error: 'bad_setup_token' });
    const id = await tx(async (c) => {
      const n = (await c.query<{ n: number }>('SELECT count(*)::int n FROM staff_users')).rows[0].n;
      if (n > 0) return null;
      const r = await c.query<{ id: string }>(
        `INSERT INTO staff_users(email, display_name, role, password_hash) VALUES ($1,$2,'admin',$3) RETURNING id`,
        [b.email.toLowerCase(), b.name, await argonHash(b.password, ARGON)],
      );
      return r.rows[0].id;
    });
    if (!id) return reply.code(409).send({ error: 'already_setup' });
    await audit({ id, display_name: b.name }, 'staff.setup');
    await createSession(reply, id, 'password');
    return { ok: true };
  });

  // ---------- вход: пароль → TOTP ----------
  const LoginIn = z.object({ email: z.string().max(200), password: z.string().max(200) });
  route(app, { method: 'POST', url: `${STAFF}/login`, tag: 'Сотрудники: вход', summary: 'Первый фактор: email и пароль', auth: 'none', body: LoginIn }, async (req, reply, b) => {
    const r = await q('SELECT * FROM staff_users WHERE email=$1 AND is_active', [b.email.toLowerCase()]);
    const u = r.rows[0];
    if (u?.locked_until && new Date(u.locked_until) > new Date()) return reply.code(429).send({ error: 'locked' });
    const ok = u?.password_hash ? await argonVerify(u.password_hash, b.password) : (await argonHash(b.password, ARGON), false);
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

  route(app, { method: 'POST', url: `${STAFF}/totp/enroll`, tag: 'Сотрудники: вход', summary: 'Выпустить TOTP-секрет (первый вход)', auth: 'staff-password' }, async (req, reply) => {
    if (!req.staff || req.staffStage !== 'password') return reply.code(401).send({ error: 'unauthorized' });
    if (req.staff.totp_enabled) return reply.code(409).send({ error: 'already_enabled' });
    const secret = generateSecret();
    await q('UPDATE staff_users SET totp_secret=$2 WHERE id=$1', [req.staff.id, seal(secret)]);
    return { secret, otpauth: generateURI({ issuer: 'NAMYS', label: req.staff.email, secret }) };
  });

  const TotpIn = z.object({ token: z.string().regex(/^\d{6}$/) });
  route(app, { method: 'POST', url: `${STAFF}/totp/verify`, tag: 'Сотрудники: вход', summary: 'Второй фактор: код TOTP', auth: 'staff-password', body: TotpIn }, async (req, reply, b) => {
    if (!req.staff || req.staffStage !== 'password') return reply.code(401).send({ error: 'unauthorized' });
    if (!(await checkTotp(req.staff.id, b.token))) {
      await audit(req.staff, 'staff.totp_failed');
      return reply.code(401).send({ error: 'bad_code' });
    }
    await q('UPDATE staff_users SET totp_enabled=true WHERE id=$1', [req.staff.id]);
    // новая сессия после повышения уровня — защита от фиксации сессии
    await q('DELETE FROM staff_sessions WHERE token_hash=$1', [sha256(req.staffToken!)]);
    await createSession(reply, req.staff.id, 'full');
    await audit(req.staff, 'staff.login');
    return { ok: true };
  });

  route(app, { method: 'POST', url: `${STAFF}/stepup`, tag: 'Сотрудники: вход', summary: 'Повторное подтверждение TOTP для критичного действия (5 минут)', auth: 'staff', body: TotpIn }, async (req, reply, b) => {
    if (!(await requireFull(req, reply))) return;
    if (!(await checkTotp(req.staff!.id, b.token))) {
      await audit(req.staff!, 'staff.stepup_failed');
      return reply.code(401).send({ error: 'bad_code' });
    }
    await q('UPDATE staff_sessions SET stepup_at=now() WHERE token_hash=$1', [sha256(req.staffToken!)]);
    await audit(req.staff!, 'staff.stepup');
    return { ok: true, validSeconds: STEPUP_MS / 1000 };
  });

  const InviteAcceptIn = z.object({ invite: z.string().max(100), password: z.string().min(12).max(200) });
  route(app, { method: 'POST', url: `${STAFF}/invite/accept`, tag: 'Сотрудники: вход', summary: 'Принять приглашение и задать пароль', auth: 'none', body: InviteAcceptIn }, async (req, reply, b) => {
    const r = await q(`SELECT id, display_name FROM staff_users WHERE invite_hash=$1 AND invite_expires>now() AND is_active`, [sha256(b.invite)]);
    if (!r.rowCount) return reply.code(404).send({ error: 'invite_invalid' });
    const u = r.rows[0];
    await q(`UPDATE staff_users SET password_hash=$2, invite_hash=NULL, invite_expires=NULL, totp_enabled=false WHERE id=$1`, [u.id, await argonHash(b.password, ARGON)]);
    await audit({ id: u.id, display_name: u.display_name }, 'staff.invite_accepted');
    await createSession(reply, u.id, 'password');
    return { needEnroll: true };
  });

  route(app, { method: 'POST', url: `${STAFF}/logout`, tag: 'Сотрудники: вход', summary: 'Выйти', auth: 'staff' }, async (req, reply) => {
    if (req.staffToken) await q('DELETE FROM staff_sessions WHERE token_hash=$1', [sha256(req.staffToken)]);
    reply.clearCookie(COOKIE, { path: STAFF });
    if (req.staff) await audit(req.staff, 'staff.logout');
    return { ok: true };
  });

  route(app, { method: 'GET', url: `${STAFF}/me`, tag: 'Сотрудники: вход', summary: 'Текущий сотрудник, роль и права', auth: 'staff' }, async (req) => ({
    staff: req.staff ? { id: req.staff.id, name: req.staff.display_name, email: req.staff.email, role: req.staff.role } : null,
    stage: req.staffStage ?? null,
    idleMinutes: config.staffIdleMinutes,
    stepUpValid: Boolean(req.stepupAt && Date.now() - new Date(req.stepupAt).getTime() < STEPUP_MS),
    permissions: req.staff ? (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(req.staff!.role, p)) : [],
  }));

  // ---------- ключи организации ----------
  route(app, { method: 'GET', url: `${STAFF}/keys`, tag: 'Ключи', summary: 'Зашифрованные приватные ключи организации (расшифровка — в браузере)', auth: 'staff' }, async (req, reply) => {
    if (!(await requireFull(req, reply))) return;
    // 'contacts' — только юристу; администратор и аудитор ключей содержимого не получают
    const role = req.staff!.role;
    const purposes = role === 'lawyer' ? ['reports', 'contacts'] : role === 'moderator' ? ['reports'] : [];
    const r = await q('SELECT purpose, public_key, enc_private_key, kdf_salt, kdf_nonce, kdf_ops, kdf_mem FROM org_keys WHERE purpose = ANY($1)', [purposes]);
    const exists = (await q<{ purpose: string }>('SELECT purpose FROM org_keys')).rows.map((x) => x.purpose);
    return { keys: r.rows, exists };
  });

  const KeyIn = z.object({
    purpose: z.enum(['reports', 'contacts']),
    publicKey: z.string().regex(B64), encPrivateKey: z.string().regex(B64).max(500),
    kdfSalt: z.string().regex(B64).max(100), kdfNonce: z.string().regex(B64).max(100),
    kdfOps: z.number().int().min(2).max(10), kdfMem: z.number().int().min(64 * 1024 * 1024).max(1024 * 1024 * 1024),
  });
  route(app, { method: 'POST', url: `${STAFF}/keys`, tag: 'Ключи', summary: 'Создать ключи организации (один раз)', auth: 'staff', body: z.array(KeyIn).min(1).max(2), permission: 'keys.manage' }, async (req, reply, b) => {
    if (!(await requirePerm(req, reply, 'keys.manage'))) return;
    if (!b.every((k) => isValidPublicKey(k.publicKey))) return reply.code(400).send({ error: 'invalid' });
    for (const k of b) {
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
  route(app, { method: 'POST', url: `${STAFF}/keys/rewrap`, tag: 'Ключи', summary: 'Сменить пароль ключа организации', auth: 'staff', body: KeyIn, stepUp: true }, async (req, reply, k) => {
    if (!(await requireFull(req, reply))) return;
    // пароль ключа меняет тот, кто им пользуется: reports — модератор/юрист, contacts — юрист
    const role = req.staff!.role;
    const allowed = k.purpose === 'contacts' ? role === 'lawyer' : role === 'lawyer' || role === 'moderator';
    if (!allowed) return reply.code(403).send({ error: 'forbidden' });
    if (!requireStepUp(req, reply)) return;
    const r = await q(
      `UPDATE org_keys SET enc_private_key=$3, kdf_salt=$4, kdf_nonce=$5, kdf_ops=$6, kdf_mem=$7
        WHERE purpose=$1 AND public_key=$2`,
      [k.purpose, k.publicKey, k.encPrivateKey, k.kdfSalt, k.kdfNonce, k.kdfOps, k.kdfMem],
    );
    if (!r.rowCount) return reply.code(409).send({ error: 'key_mismatch' });
    await audit(req.staff!, 'keys.passphrase_changed', null, { purpose: k.purpose });
    return { ok: true };
  });

  // ---------- сотрудники ----------
  route(app, { method: 'GET', url: `${STAFF}/staff`, tag: 'Сотрудники', summary: 'Список сотрудников', auth: 'staff' }, async (req, reply) => {
    if (!(await requireFull(req, reply))) return;
    const full = can(req.staff!.role, 'staff.manage');
    const r = await q(`SELECT id, display_name, role, ${full ? 'email,' : ''} is_active, totp_enabled, (invite_hash IS NOT NULL) AS invited, created_at
                         FROM staff_users ORDER BY created_at`);
    return { staff: r.rows };
  });

  const InviteIn = z.object({ email: z.email().max(200), name: z.string().min(2).max(80), role: z.enum(ROLES) });
  route(app, { method: 'POST', url: `${STAFF}/staff`, tag: 'Сотрудники', summary: 'Пригласить сотрудника (ссылка на 72 часа)', auth: 'staff', body: InviteIn, permission: 'staff.manage' }, async (req, reply, b) => {
    if (!(await requirePerm(req, reply, 'staff.manage'))) return;
    const invite = randomToken(24);
    let id: string;
    try {
      id = (await q<{ id: string }>(`INSERT INTO staff_users(email, display_name, role, invite_hash, invite_expires) VALUES ($1,$2,$3,$4, now()+interval '72 hours') RETURNING id`,
        [b.email.toLowerCase(), b.name, b.role, sha256(invite)])).rows[0].id;
    } catch (e: any) {
      if (e?.code === '23505') return reply.code(409).send({ error: 'exists' });
      throw e;
    }
    await audit(req.staff!, 'staff.invited', null, { user: id, role: b.role });
    const base = config.adminHost ? `https://${config.adminHost}` : config.publicUrl;
    return { inviteUrl: `${base}/admin/invite#${invite}` };
  });

  const StaffUpd = z.object({ isActive: z.boolean().optional(), role: z.enum(ROLES).optional(), resetTotp: z.boolean().optional() });
  route(app, { method: 'POST', url: `${STAFF}/staff/:id`, tag: 'Сотрудники', summary: 'Изменить роль, заблокировать, сбросить второй фактор', auth: 'staff', body: StaffUpd, permission: 'staff.manage', stepUp: true }, async (req, reply, b) => {
    if (!(await requirePerm(req, reply, 'staff.manage'))) return;
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success || id === req.staff!.id) return reply.code(400).send({ error: 'invalid' });
    if ((b.role || b.resetTotp) && !requireStepUp(req, reply)) return;
    if (b.isActive !== undefined) await q('UPDATE staff_users SET is_active=$2 WHERE id=$1', [id, b.isActive]);
    if (b.role) {
      await q('UPDATE staff_users SET role=$2 WHERE id=$1', [id, b.role]);
      // при смене роли снимаем назначения: новые права не должны наследовать старые дела
      await q('UPDATE reports SET assignee_id=NULL WHERE assignee_id=$1', [id]);
    }
    if (b.resetTotp) await q('UPDATE staff_users SET totp_enabled=false, totp_secret=NULL WHERE id=$1', [id]);
    if (b.isActive === false || b.resetTotp || b.role) await q('DELETE FROM staff_sessions WHERE user_id=$1', [id]);
    await audit(req.staff!, 'staff.updated', null, { user: id, ...b });
    return { ok: true };
  });
}
