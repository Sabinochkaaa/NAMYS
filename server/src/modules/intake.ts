import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { q, tx } from '../db.js';
import { config } from '../config.js';
import { issueChallenge, verifyPow } from '../lib/pow.js';
import { clientKey, hit } from '../lib/ratelimit.js';
import { seal } from '../lib/secrets.js';
import { isValidPublicKey } from '../lib/envelope.js';
import { verifyInitData } from '../lib/telegram.js';
import { route } from '../lib/openapi.js';
import { ANONYMITY, CATEGORIES, CODE_RE, CONSENT_VERSION, FINAL_STATUSES, REGIONS, addBusinessDays } from '../constants.js';
import { ARGON, V1, bearer, ct, jitter, orgPublicKey, readToken, signToken } from './common.js';
import { acceptFile } from './evidence.js';
import { refActive } from './reference.js';

/*
 * Intake + Secure Access + публичная часть Messaging (ТЗ v2.0, п. 4, 10.1).
 * Код и секретная фраза создаются на устройстве заявителя; сервер получает только
 * производный authSecret и хранит Argon2id-проверочное значение с уникальной солью.
 */

// Счётчик неудачных попыток по коду — в памяти, без IP; плюс общий счётчик для мониторинга перебора
const codeAttempts = new Map<string, { n: number; until: number }>();
let failedThisHour = 0;
setInterval(() => {
  if (failedThisHour > 200) console.warn(`[security] много неудачных входов по коду за час: ${failedThisHour}`);
  failedThisHour = 0;
}, 3600_000).unref();

export async function intakeRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: `${V1}/config`, tag: 'Публичное', summary: 'Конфигурация клиента: ключи организации, лимиты, режим окружения', auth: 'none' }, async () => ({
    pilotMode: config.pilotMode,
    env: config.appEnv,
    keys: { reports: await orgPublicKey('reports'), contacts: await orgPublicKey('contacts') },
    maxFileMb: config.maxFileMb,
    maxFiles: config.maxFiles,
    maxMediaSeconds: config.maxMediaSeconds,
    telegram: Boolean(config.telegramToken),
    avScan: Boolean(config.clamavHost),
    consentVersion: CONSENT_VERSION,
  }));

  route(app, { method: 'GET', url: `${V1}/pow`, tag: 'Публичное', summary: 'Задача proof-of-work (нетрекинговая антибот-проверка)', auth: 'none' }, async () => issueChallenge());

  // ---------- подача ----------
  const ReportIn = z.object({
    code: z.string().regex(CODE_RE),
    authSecret: z.string().regex(/^[0-9a-f]{64}$/),
    reporterPk: z.string().regex(/^[A-Za-z0-9+/=]{40,60}$/),
    category: z.enum(CATEGORIES),
    sphere: z.string().regex(/^[a-z_]{2,40}$/),
    region: z.enum(REGIONS),
    eventPeriod: z.string().max(40).optional().nullable(),
    anonymity: z.enum(ANONYMITY),
    consentVersion: z.string().max(40),
    lang: z.enum(['ru', 'kk', 'en']),
    bodyCt: ct(200_000),
    contactCt: ct(10_000).optional().nullable(),
    pow: z.object({ challenge: z.string().max(300), nonce: z.string().max(12) }),
  });

  route(app, { method: 'POST', url: `${V1}/reports`, tag: 'Подача', summary: 'Создать обращение (идемпотентно по паре код + секрет)', auth: 'none', body: ReportIn }, async (req, reply, b) => {
    if (!hit(clientKey(req.ip, 'report'), config.reportsPerHourPerClient, 3600_000)) return reply.code(429).send({ error: 'rate_limited' });
    if (!verifyPow(b.pow.challenge, b.pow.nonce)) return reply.code(400).send({ error: 'pow_failed' });
    if (!isValidPublicKey(b.reporterPk)) return reply.code(400).send({ error: 'invalid' });
    if (!refActive('sphere', b.sphere)) return reply.code(400).send({ error: 'invalid', fields: ['sphere'] });
    if (b.consentVersion !== CONSENT_VERSION) return reply.code(409).send({ error: 'consent_outdated' });
    if (!(await orgPublicKey('reports'))) return reply.code(503).send({ error: 'not_configured' });
    if (b.anonymity !== 'anonymous' && !b.contactCt) return reply.code(400).send({ error: 'contact_required' });
    if (b.anonymity === 'anonymous' && b.contactCt) return reply.code(400).send({ error: 'invalid' });
    if (b.contactCt && !(await orgPublicKey('contacts'))) return reply.code(503).send({ error: 'not_configured' });

    // Идемпотентность: повтор после сетевого сбоя с тем же кодом и тем же секретом не создаёт дубль
    const existing = await q<{ id: string; auth_hash: string }>('SELECT id, auth_hash FROM reports WHERE code=$1', [b.code]);
    if (existing.rowCount) {
      if (await argonVerify(existing.rows[0].auth_hash, b.authSecret)) return { uploadToken: signToken('upload', existing.rows[0].id, 30 * 60_000), repeated: true };
      return reply.code(409).send({ error: 'code_taken' });
    }

    const authHash = await argonHash(b.authSecret, ARGON);
    try {
      const id = await tx(async (c) => {
        const r = await c.query<{ id: string }>(
          `INSERT INTO reports(code, auth_hash, reporter_pk, category, sphere, region, event_period, anonymity, lang, body_ct, consent_version, sla_due_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [b.code, authHash, b.reporterPk, b.category, b.sphere, b.region, b.eventPeriod ?? null, b.anonymity, b.lang, b.bodyCt, b.consentVersion, addBusinessDays(new Date(), 3)],
        );
        const id = r.rows[0].id;
        await c.query(`INSERT INTO status_events(report_id, from_status, to_status, actor_role) VALUES ($1, NULL, 'received', 'system')`, [id]);
        await c.query(`INSERT INTO consent_records(report_id, mode, consent_version, purpose, action) VALUES ($1,$2,$3,'report_processing','granted')`,
          [id, b.anonymity, b.consentVersion]);
        if (b.contactCt) await c.query('INSERT INTO report_contacts(report_id, contact_ct) VALUES ($1,$2)', [id, b.contactCt]);
        return id;
      });
      return { uploadToken: signToken('upload', id, 30 * 60_000), repeated: false };
    } catch (e: any) {
      if (e?.code === '23505') return reply.code(409).send({ error: 'code_taken' });
      throw e;
    }
  });

  route(app, { method: 'POST', url: `${V1}/reports/files`, tag: 'Подача', summary: 'Загрузить доказательство (одно на запрос)', auth: 'upload', multipart: true }, async (req, reply) => {
    const reportId = readToken('upload', req.headers['x-upload-token'] as string | undefined);
    if (!reportId) return reply.code(401).send({ error: 'unauthorized' });
    const r = await acceptFile(req, reportId, null, config.maxFiles);
    return reply.code(r.status).send(r.status === 200 ? { kind: r.kind, sha256: r.sha256 } : { error: r.error });
  });

  // ---------- вход заявителя ----------
  const SessionIn = z.object({ code: z.string().max(20), authSecret: z.string().regex(/^[0-9a-f]{64}$/) });
  route(app, { method: 'POST', url: `${V1}/session`, tag: 'Доступ заявителя', summary: 'Войти по коду и производному секрету; ошибки неотличимы', auth: 'none', body: SessionIn }, async (req, reply, b) => {
    if (!hit(clientKey(req.ip, 'session'), 20, 15 * 60_000)) return reply.code(429).send({ error: 'rate_limited' });
    const code = b.code.toUpperCase();
    const att = codeAttempts.get(code);
    if (att && att.until > Date.now() && att.n >= 5) { await jitter(); return reply.code(429).send({ error: 'rate_limited' }); }

    const r = CODE_RE.test(code) ? await q<{ id: string; auth_hash: string }>('SELECT id, auth_hash FROM reports WHERE code=$1', [code]) : { rowCount: 0, rows: [] };
    // одинаковая работа и задержка при неверном коде и при неверной фразе
    const ok = r.rowCount ? await argonVerify(r.rows[0].auth_hash, b.authSecret) : (await argonHash(b.authSecret, ARGON), false);
    await jitter();
    if (!ok) {
      failedThisHour++;
      const cur = codeAttempts.get(code);
      codeAttempts.set(code, { n: (cur && cur.until > Date.now() ? cur.n : 0) + 1, until: Date.now() + 15 * 60_000 });
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    codeAttempts.delete(code);
    return { token: signToken('reporter', r.rows[0].id, 30 * 60_000), expiresIn: 1800 };
  });

  async function reporter(req: FastifyRequest) {
    const id = readToken('reporter', bearer(req));
    if (!id) return null;
    const r = await q('SELECT * FROM reports WHERE id=$1', [id]);
    return r.rows[0] ?? null;
  }

  route(app, { method: 'GET', url: `${V1}/me/report`, tag: 'Доступ заявителя', summary: 'Статус, история и переписка своего обращения', auth: 'reporter' }, async (req, reply) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    const msgs = await q(
      `SELECT m.id, m.author, m.kind, m.status, m.ct_reporter, m.created_at, m.read_at, u.role AS staff_role,
              (SELECT count(*)::int FROM report_files f WHERE f.message_id=m.id) AS files
         FROM report_messages m LEFT JOIN staff_users u ON u.id=m.staff_id WHERE m.report_id=$1 AND m.visible_to_reporter ORDER BY m.created_at`,
      [rep.id],
    );
    // прочтение заявителем сообщений сотрудников
    await q(`UPDATE report_messages SET read_at=now() WHERE report_id=$1 AND author<>'reporter' AND read_at IS NULL`, [rep.id]);
    const events = await q(`SELECT to_status AS status, reason_code, created_at FROM status_events WHERE report_id=$1 ORDER BY id`, [rep.id]);
    const transfer = await q(`SELECT channel, sent_on FROM transfer_records WHERE report_id=$1 AND state='sent' ORDER BY recorded_at DESC LIMIT 1`, [rep.id]);
    const files = await q<{ n: number }>('SELECT count(*)::int n FROM report_files WHERE report_id=$1 AND message_id IS NULL', [rep.id]);
    const sub = await q('SELECT 1 FROM tg_subscriptions WHERE report_id=$1', [rep.id]);
    const del = await q(`SELECT state, refuse_code, created_at FROM deletion_requests WHERE report_id=$1 ORDER BY created_at DESC LIMIT 1`, [rep.id]);
    return {
      code: rep.code,
      status: rep.status,
      category: rep.category,
      sphere: rep.sphere,
      region: rep.region,
      anonymity: rep.anonymity,
      createdAt: rep.created_at,
      history: events.rows,
      transferred: transfer.rows[0] ?? null,
      files: files.rows[0].n,
      messages: msgs.rows,
      telegram: Boolean(sub.rowCount),
      deletion: del.rows[0] ?? null,
      canWrite: !FINAL_STATUSES.includes(rep.status),
      awaitingReply: rep.status === 'need_info',
    };
  });

  const MsgIn = z.object({ ctOrg: ct(40_000), ctReporter: ct(40_000) });
  route(app, { method: 'POST', url: `${V1}/me/messages`, tag: 'Доступ заявителя', summary: 'Отправить сообщение в анонимный чат', auth: 'reporter', body: MsgIn }, async (req, reply, b) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    if (FINAL_STATUSES.includes(rep.status)) return reply.code(409).send({ error: 'closed' });
    if (!hit(clientKey(req.ip, 'msg'), 30, 3600_000)) return reply.code(429).send({ error: 'rate_limited' });
    const m = await q<{ id: string }>(
      `INSERT INTO report_messages(report_id, author, ct_org, ct_reporter) VALUES ($1,'reporter',$2,$3) RETURNING id`,
      [rep.id, b.ctOrg, b.ctReporter],
    );
    await q('UPDATE reports SET updated_at=now() WHERE id=$1', [rep.id]);
    return { messageId: m.rows[0].id, uploadToken: signToken('msgupload', `${rep.id}:${m.rows[0].id}`, 15 * 60_000) };
  });

  route(app, { method: 'POST', url: `${V1}/me/files`, tag: 'Доступ заявителя', summary: 'Приложить файл к своему сообщению', auth: 'upload', multipart: true }, async (req, reply) => {
    const v = readToken('msgupload', req.headers['x-upload-token'] as string | undefined);
    if (!v) return reply.code(401).send({ error: 'unauthorized' });
    const [reportId, messageId] = v.split(':');
    const r = await acceptFile(req, reportId, messageId, 5);
    return reply.code(r.status).send(r.status === 200 ? { kind: r.kind, sha256: r.sha256 } : { error: r.error });
  });

  // Смена режима только в сторону меньшей анонимности (ТЗ v2.0, п. 4.3), с записью версии согласия
  const ContactIn = z.object({ anonymity: z.enum(['confidential', 'open']), contactCt: ct(10_000), consentVersion: z.string().max(40) });
  route(app, { method: 'POST', url: `${V1}/me/contact`, tag: 'Доступ заявителя', summary: 'Перейти в режим «Конфиденциально» или «Открыто»', auth: 'reporter', body: ContactIn }, async (req, reply, b) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    if (b.consentVersion !== CONSENT_VERSION) return reply.code(409).send({ error: 'consent_outdated' });
    const order = { anonymous: 0, confidential: 1, open: 2 } as const;
    if (order[b.anonymity] <= order[rep.anonymity as keyof typeof order]) return reply.code(409).send({ error: 'only_less_anonymous' });
    await tx(async (c) => {
      await c.query('UPDATE reports SET anonymity=$2, consent_version=$3, updated_at=now() WHERE id=$1', [rep.id, b.anonymity, b.consentVersion]);
      await c.query(
        `INSERT INTO report_contacts(report_id, contact_ct) VALUES ($1,$2) ON CONFLICT (report_id) DO UPDATE SET contact_ct=EXCLUDED.contact_ct`,
        [rep.id, b.contactCt],
      );
      await c.query(`INSERT INTO consent_records(report_id, mode, consent_version, purpose, action) VALUES ($1,$2,$3,'contact_with_reporter','upgraded')`,
        [rep.id, b.anonymity, b.consentVersion]);
    });
    return { ok: true };
  });

  // Запрос удаления (ТЗ v2.0, п. 3): решение принимает юрист; при legal hold — мотивированный отказ
  route(app, { method: 'POST', url: `${V1}/me/deletion-request`, tag: 'Доступ заявителя', summary: 'Запросить удаление обращения', auth: 'reporter' }, async (req, reply) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    const pending = await q(`SELECT 1 FROM deletion_requests WHERE report_id=$1 AND state='pending'`, [rep.id]);
    if (pending.rowCount) return reply.code(409).send({ error: 'already_requested' });
    await q(`INSERT INTO deletion_requests(report_id, report_code, source) VALUES ($1,$2,'reporter')`, [rep.id, rep.code]);
    return { ok: true };
  });

  const TgIn = z.object({ initData: z.string().max(4096).optional(), enable: z.boolean() });
  route(app, { method: 'POST', url: `${V1}/me/telegram`, tag: 'Доступ заявителя', summary: 'Включить или выключить нейтральные уведомления в Telegram', auth: 'reporter', body: TgIn }, async (req, reply, b) => {
    const rep = await reporter(req);
    if (!rep) return reply.code(401).send({ error: 'unauthorized' });
    if (!b.enable) {
      await q('DELETE FROM tg_subscriptions WHERE report_id=$1', [rep.id]);
      await q(`INSERT INTO consent_records(report_id, mode, consent_version, purpose, action) VALUES ($1,$2,$3,'neutral_notifications','notifications_off')`, [rep.id, rep.anonymity, CONSENT_VERSION]);
      return { ok: true };
    }
    const v = b.initData ? verifyInitData(b.initData) : null;
    if (!v) return reply.code(400).send({ error: 'invalid_init_data' });
    // chat_id нужен, чтобы отправить уведомление; хранится зашифрованным отдельно и удаляется при отключении/закрытии (ADR-0006)
    await q(
      `INSERT INTO tg_subscriptions(report_id, chat_ct) VALUES ($1,$2) ON CONFLICT (report_id) DO UPDATE SET chat_ct=EXCLUDED.chat_ct`,
      [rep.id, seal(String(v.chatId))],
    );
    await q(`INSERT INTO consent_records(report_id, mode, consent_version, purpose, action) VALUES ($1,$2,$3,'neutral_notifications','notifications_on')`, [rep.id, rep.anonymity, CONSENT_VERSION]);
    return { ok: true };
  });
}
