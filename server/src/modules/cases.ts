import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q, tx } from '../db.js';
import { audit, verifyChain } from '../lib/audit.js';
import { notifyReporter } from '../lib/telegram.js';
import { storage } from '../lib/storage.js';
import { route } from '../lib/openapi.js';
import { CATEGORIES, FINAL_STATUSES, PRIORITIES, REGIONS, STATUSES, TAGS, can, findTransition, TRANSITIONS, type Status } from '../constants.js';
import { STAFF, ct, uuid } from './common.js';
import { caseAccess, requireFull, requirePerm } from './iam.js';
import { refActive } from './reference.js';

/*
 * Case + Messaging (сотрудники) — ТЗ v2.0, п. 6.
 * Содержимое дела видит только назначенный модератор/юрист. Администратор и аудитор видят метаданные очереди.
 */
const QueueQ = z.object({
  status: z.enum(STATUSES).optional(),
  category: z.enum(CATEGORIES).optional(),
  region: z.enum(REGIONS).optional(),
  priority: z.enum(PRIORITIES).optional(),
  assignee: z.union([uuid, z.literal('none'), z.literal('me')]).optional(),
  tag: z.enum(TAGS).optional(),
  hasFiles: z.enum(['1', '0']).optional(),
  overdue: z.enum(['1']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  sort: z.enum(['sla', 'new', 'priority']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export async function caseRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: `${STAFF}/cases`, tag: 'Дела', summary: 'Очередь с фильтрами и пагинацией (только разрешённые дела)', auth: 'staff' }, async (req, reply) => {
    if (!(await requireFull(req, reply))) return;
    const s = req.staff!;
    const p = QueueQ.safeParse(req.query);
    if (!p.success) return reply.code(400).send({ error: 'invalid' });
    const f = p.data;
    const metaOnly = can(s.role, 'queue.metadata');
    const where: string[] = [];
    const args: unknown[] = [];
    const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
    if (!metaOnly) add('r.assignee_id = ?', s.id); // модератор и юрист — только назначенные им дела
    if (f.status) add('r.status = ?', f.status);
    if (f.category) add('r.category = ?', f.category);
    if (f.region) add('r.region = ?', f.region);
    if (f.priority) add('r.priority = ?', f.priority);
    if (f.tag) add('? = ANY(r.tags)', f.tag);
    if (f.assignee === 'none') where.push('r.assignee_id IS NULL');
    else if (f.assignee === 'me') add('r.assignee_id = ?', s.id);
    else if (f.assignee) add('r.assignee_id = ?', f.assignee);
    if (f.hasFiles === '1') where.push('EXISTS (SELECT 1 FROM report_files x WHERE x.report_id=r.id)');
    if (f.hasFiles === '0') where.push('NOT EXISTS (SELECT 1 FROM report_files x WHERE x.report_id=r.id)');
    if (f.overdue) where.push(`r.first_response_at IS NULL AND r.sla_due_at < now() AND r.status NOT IN ('closed','rejected')`);
    if (f.from) add('r.created_at >= ?::date', f.from);
    if (f.to) add(`r.created_at < (?::date + interval '1 day')`, f.to);
    const order = f.sort === 'new' ? 'r.created_at DESC'
      : f.sort === 'priority' ? `array_position(ARRAY['urgent','high','normal','low'], r.priority), r.sla_due_at`
      : `(r.status IN ('closed','rejected')), r.sla_due_at NULLS LAST`;
    const limit = f.limit ?? 50;
    const offset = f.offset ?? 0;
    const sql = `SELECT r.id, r.code, r.category, r.sphere, r.region, r.status, r.priority, r.tags, r.anonymity,
                        r.assignee_id, u.display_name AS assignee_name, r.created_at, r.updated_at, r.sla_due_at, r.first_response_at,
                        (r.first_response_at IS NULL AND r.sla_due_at < now() AND r.status NOT IN ('closed','rejected')) AS overdue,
                        (SELECT count(*)::int FROM report_files x WHERE x.report_id=r.id) AS files,
                        (SELECT count(*)::int FROM report_messages m WHERE m.report_id=r.id AND m.author='reporter' AND m.read_at IS NULL) AS unread
                        ${metaOnly ? '' : ', r.body_ct'}
                   FROM reports r LEFT JOIN staff_users u ON u.id=r.assignee_id
                  ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                  ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`;
    const r = await q(sql, args);
    const total = (await q<{ n: number }>(`SELECT count(*)::int n FROM reports r ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`, args)).rows[0].n;
    return { cases: r.rows, total, limit, offset, contentAccess: !metaOnly };
  });

  route(app, { method: 'GET', url: `${STAFF}/cases/:id`, tag: 'Дела', summary: 'Карточка дела: описание, файлы, переписка, история, заметки, передача, журнал доступа', auth: 'staff', permission: 'case.content' }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const rep = await caseAccess(req, reply, id, 'case.content');
    if (!rep) return;
    const { auth_hash: _a, ...report } = rep; // reporter_pk — публичный ключ, нужен для шифрования ответов
    const [messages, notes, files, events, transfers, holds, approvals, access, deletion] = await Promise.all([
      q(`SELECT m.id, m.author, m.kind, m.status, m.ct_org, m.created_at, m.read_at, u.display_name AS staff_name, u.role AS staff_role
           FROM report_messages m LEFT JOIN staff_users u ON u.id=m.staff_id WHERE report_id=$1 ORDER BY created_at`, [id]),
      q(`SELECT n.id, n.ct_org, n.created_at, u.display_name AS staff_name FROM report_notes n LEFT JOIN staff_users u ON u.id=n.staff_id
          WHERE report_id=$1 ORDER BY created_at`, [id]),
      q(`SELECT id, message_id, kind, mime, size_bytes, name_ct, scan_status, sha256_original, sha256_clean, processing, created_at
           FROM report_files WHERE report_id=$1 ORDER BY created_at`, [id]),
      q(`SELECT e.from_status, e.to_status, e.reason_code, e.actor_role, e.created_at, u.display_name AS staff_name
           FROM status_events e LEFT JOIN staff_users u ON u.id=e.staff_id WHERE report_id=$1 ORDER BY e.id`, [id]),
      q(`SELECT t.*, p.display_name AS prepared_name, rb.display_name AS recorded_name, a.state AS approval_state, ab.display_name AS approved_name
           FROM transfer_records t JOIN staff_users p ON p.id=t.prepared_by
           LEFT JOIN staff_users rb ON rb.id=t.recorded_by
           LEFT JOIN approvals a ON a.id=t.approval_id LEFT JOIN staff_users ab ON ab.id=a.decided_by
          WHERE t.report_id=$1 ORDER BY t.created_at DESC`, [id]),
      q(`SELECT h.id, h.reason_code, h.created_at, h.released_at, u.display_name AS set_by_name FROM legal_holds h JOIN staff_users u ON u.id=h.set_by
          WHERE report_id=$1 ORDER BY created_at DESC`, [id]),
      q(`SELECT a.id, a.kind, a.state, a.reason_code, a.valid_until, a.created_at, a.requested_by, r.display_name AS requested_name, d.display_name AS decided_name
           FROM approvals a JOIN staff_users r ON r.id=a.requested_by LEFT JOIN staff_users d ON d.id=a.decided_by
          WHERE a.report_id=$1 ORDER BY a.created_at DESC`, [id]),
      q(`SELECT action, staff_name, created_at FROM audit_log WHERE report_id=$1 ORDER BY id DESC LIMIT 200`, [id]),
      q(`SELECT id, state, source, refuse_code, created_at FROM deletion_requests WHERE report_id=$1 ORDER BY created_at DESC`, [id]),
    ]);
    await q(`UPDATE report_messages SET read_at=now() WHERE report_id=$1 AND author='reporter' AND read_at IS NULL`, [id]);
    await audit(req.staff!, 'case.opened', id);
    return {
      report, messages: messages.rows, notes: notes.rows, files: files.rows, events: events.rows,
      transfers: transfers.rows, holds: holds.rows, approvals: approvals.rows, access: access.rows, deletion: deletion.rows,
      hasContact: report.anonymity !== 'anonymous',
      transitions: (TRANSITIONS[rep.status as Status] ?? []).filter((t) => t.roles.includes(req.staff!.role)),
    };
  });

  const StatusIn = z.object({
    to: z.enum(STATUSES),
    reasonCode: z.string().max(40).optional(),
    ctOrg: ct(40_000).optional(),
    ctReporter: ct(40_000).optional(),
  });
  route(app, { method: 'POST', url: `${STAFF}/cases/:id/status`, tag: 'Дела', summary: 'Сменить статус по матрице переходов (причина и сообщение заявителю — где требуется)', auth: 'staff', body: StatusIn, permission: 'case.status' }, async (req, reply, b) => {
    const { id } = req.params as { id: string };
    const rep = await caseAccess(req, reply, id, 'case.status');
    if (!rep) return;
    if (b.to === 'transferred') return reply.code(409).send({ error: 'transfer_requires_record' });
    const t = findTransition(rep.status, b.to, req.staff!.role);
    if (!t) return reply.code(409).send({ error: 'transition_not_allowed' });
    if (t.reason && !(b.reasonCode && refActive(t.reason, b.reasonCode))) return reply.code(400).send({ error: 'reason_required' });
    if (t.externalMessage && !(b.ctOrg && b.ctReporter)) return reply.code(400).send({ error: 'message_required' });
    if (Boolean(b.ctOrg) !== Boolean(b.ctReporter)) return reply.code(400).send({ error: 'invalid' });
    const ok = await tx(async (c) => {
      const cur = await c.query('SELECT status FROM reports WHERE id=$1 FOR UPDATE', [id]);
      if (cur.rows[0]?.status !== rep.status) return false; // гонка: статус изменили параллельно
      await c.query(
        `UPDATE reports SET status=$2, updated_at=now(), first_response_at=COALESCE(first_response_at, now()),
           closed_at = CASE WHEN $2 = ANY($3::text[]) THEN now() ELSE NULL END,
           close_reason = CASE WHEN $2 = ANY($3::text[]) THEN $4 ELSE close_reason END
         WHERE id=$1`,
        [id, b.to, FINAL_STATUSES, b.reasonCode ?? null],
      );
      await c.query(`INSERT INTO status_events(report_id, from_status, to_status, reason_code, staff_id, actor_role) VALUES ($1,$2,$3,$4,$5,$6)`,
        [id, rep.status, b.to, b.reasonCode ?? null, req.staff!.id, req.staff!.role]);
      if (b.ctOrg && b.ctReporter) {
        await c.query(`INSERT INTO report_messages(report_id, author, kind, status, ct_org, ct_reporter, staff_id) VALUES ($1,'staff','status',$2,$3,$4,$5)`,
          [id, b.to, b.ctOrg, b.ctReporter, req.staff!.id]);
      }
      if (FINAL_STATUSES.includes(b.to)) await c.query('DELETE FROM tg_subscriptions WHERE report_id=$1', [id]);
      return true;
    });
    if (!ok) return reply.code(409).send({ error: 'conflict' });
    await audit(req.staff!, 'case.status_changed', id, { from: rep.status, to: b.to, reason: b.reasonCode ?? null });
    if (b.ctReporter) await notifyReporter(id, rep.lang);
    return { ok: true };
  });

  const MsgIn = z.object({ ctOrg: ct(40_000), ctReporter: ct(40_000) });
  route(app, { method: 'POST', url: `${STAFF}/cases/:id/messages`, tag: 'Дела', summary: 'Сообщение заявителю (проверено человеком перед отправкой)', auth: 'staff', body: MsgIn, permission: 'case.message' }, async (req, reply, b) => {
    const { id } = req.params as { id: string };
    const rep = await caseAccess(req, reply, id, 'case.message');
    if (!rep) return;
    if (FINAL_STATUSES.includes(rep.status)) return reply.code(409).send({ error: 'closed' });
    await q(`INSERT INTO report_messages(report_id, author, ct_org, ct_reporter, staff_id) VALUES ($1,'staff',$2,$3,$4)`, [id, b.ctOrg, b.ctReporter, req.staff!.id]);
    await q('UPDATE reports SET updated_at=now(), first_response_at=COALESCE(first_response_at, now()) WHERE id=$1', [id]);
    await audit(req.staff!, 'case.message_sent', id);
    await notifyReporter(id, rep.lang);
    return { ok: true };
  });

  route(app, { method: 'POST', url: `${STAFF}/cases/:id/notes`, tag: 'Дела', summary: 'Внутренняя заметка (не видна заявителю, не входит в пакет)', auth: 'staff', body: z.object({ ctOrg: ct(40_000) }), permission: 'case.note' }, async (req, reply, b) => {
    const { id } = req.params as { id: string };
    if (!(await caseAccess(req, reply, id, 'case.note'))) return;
    await q('INSERT INTO report_notes(report_id, staff_id, ct_org) VALUES ($1,$2,$3)', [id, req.staff!.id, b.ctOrg]);
    await audit(req.staff!, 'case.note_added', id);
    return { ok: true };
  });

  route(app, { method: 'POST', url: `${STAFF}/cases/:id/meta`, tag: 'Дела', summary: 'Метки и приоритет', auth: 'staff', body: z.object({ tags: z.array(z.enum(TAGS)).max(4).optional(), priority: z.enum(PRIORITIES).optional() }), permission: 'case.priority' }, async (req, reply, b) => {
    const { id } = req.params as { id: string };
    if (!(await caseAccess(req, reply, id, 'case.priority'))) return;
    if (b.tags) await q('UPDATE reports SET tags=$2, updated_at=now() WHERE id=$1', [id, [...new Set(b.tags)]]);
    if (b.priority) await q('UPDATE reports SET priority=$2, updated_at=now() WHERE id=$1', [id, b.priority]);
    await audit(req.staff!, 'case.meta_changed', id, { tags: b.tags?.join(',') ?? null, priority: b.priority ?? null });
    return { ok: true };
  });

  route(app, { method: 'POST', url: `${STAFF}/cases/:id/assign`, tag: 'Дела', summary: 'Назначить ответственного (модератор или юрист)', auth: 'staff', body: z.object({ userId: uuid.nullable() }), permission: 'case.assign' }, async (req, reply, b) => {
    if (!(await requirePerm(req, reply, 'case.assign'))) return;
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) return reply.code(404).send({ error: 'not_found' });
    if (b.userId) {
      const u = await q(`SELECT role FROM staff_users WHERE id=$1 AND is_active AND role IN ('moderator','lawyer') AND totp_enabled`, [b.userId]);
      if (!u.rowCount) return reply.code(400).send({ error: 'assignee_invalid' });
    }
    const r = await q('UPDATE reports SET assignee_id=$2, updated_at=now() WHERE id=$1', [id, b.userId]);
    if (!r.rowCount) return reply.code(404).send({ error: 'not_found' });
    await audit(req.staff!, 'case.assigned', id, { to: b.userId ?? 'none' });
    return { ok: true };
  });

  // Файл отдаётся зашифрованным; расшифровка и просмотр — в изолированной области браузера сотрудника
  route(app, { method: 'GET', url: `${STAFF}/files/:id`, tag: 'Доказательства', summary: 'Получить зашифрованный файл (каждый доступ — в журнале)', auth: 'staff', permission: 'case.content' }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) return reply.code(404).send({ error: 'not_found' });
    const f = await q(`SELECT report_id, mime, key_sealed, iv FROM report_files WHERE id=$1`, [id]);
    if (!f.rowCount) return reply.code(404).send({ error: 'not_found' });
    if (!(await caseAccess(req, reply, f.rows[0].report_id, 'case.content'))) return;
    const data = await storage.get(id);
    if (!data) return reply.code(404).send({ error: 'not_found' });
    await audit(req.staff!, 'evidence.accessed', f.rows[0].report_id, { file: id });
    reply.header('x-key-sealed', f.rows[0].key_sealed).header('x-iv', f.rows[0].iv).header('x-mime', f.rows[0].mime)
      .header('cache-control', 'no-store').header('content-disposition', 'attachment').type('application/octet-stream');
    return reply.send(data);
  });

  // ---------- шаблоны ----------
  route(app, { method: 'GET', url: `${STAFF}/templates`, tag: 'Шаблоны', summary: 'Шаблоны ответов KZ/RU', auth: 'staff' }, async (req, reply) => {
    if (!(await requireFull(req, reply))) return;
    return { templates: (await q('SELECT id, title, body_ru, body_kk FROM reply_templates ORDER BY created_at')).rows };
  });
  route(app, { method: 'POST', url: `${STAFF}/templates`, tag: 'Шаблоны', summary: 'Добавить шаблон', auth: 'staff', body: z.object({ title: z.string().min(2).max(80), bodyRu: z.string().min(2).max(4000), bodyKk: z.string().min(2).max(4000) }), permission: 'templates.manage' }, async (req, reply, b) => {
    if (!(await requirePerm(req, reply, 'templates.manage'))) return;
    await q('INSERT INTO reply_templates(title, body_ru, body_kk) VALUES ($1,$2,$3)', [b.title, b.bodyRu, b.bodyKk]);
    await audit(req.staff!, 'template.created', null, { title: b.title });
    return { ok: true };
  });
  route(app, { method: 'DELETE', url: `${STAFF}/templates/:id`, tag: 'Шаблоны', summary: 'Удалить шаблон', auth: 'staff', permission: 'templates.manage' }, async (req, reply) => {
    if (!(await requirePerm(req, reply, 'templates.manage'))) return;
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) return reply.code(404).send({ error: 'not_found' });
    await q('DELETE FROM reply_templates WHERE id=$1', [id]);
    await audit(req.staff!, 'template.deleted', null, { id });
    return { ok: true };
  });

  // ---------- журнал и статистика ----------
  route(app, { method: 'GET', url: `${STAFF}/audit`, tag: 'Журнал', summary: 'Журнал действий и проверка целостности цепочки', auth: 'staff', permission: 'audit.read' }, async (req, reply) => {
    if (!(await requirePerm(req, reply, 'audit.read'))) return;
    const all = await q('SELECT * FROM audit_log ORDER BY id');
    await audit(req.staff!, 'audit.viewed');
    return { intact: verifyChain(all.rows), total: all.rowCount, entries: all.rows.slice(-500).reverse().map(({ prev_hash: _p, ...e }) => e) };
  });

  route(app, { method: 'GET', url: `${STAFF}/stats`, tag: 'Журнал', summary: 'Внутренняя статистика очереди и SLA', auth: 'staff', permission: 'stats.read' }, async (req, reply) => {
    if (!(await requirePerm(req, reply, 'stats.read'))) return;
    const by = async (col: string) => (await q(`SELECT ${col} AS key, count(*)::int n FROM reports GROUP BY ${col} ORDER BY n DESC`)).rows;
    const avg = (await q(
      `SELECT round(avg(extract(epoch FROM first_response_at - created_at))/3600)::int AS first_h,
              round(avg(extract(epoch FROM closed_at - created_at))/86400)::int AS close_d,
              count(*) FILTER (WHERE first_response_at IS NULL AND sla_due_at < now() AND status NOT IN ('closed','rejected'))::int AS overdue,
              count(*) FILTER (WHERE assignee_id IS NULL AND status NOT IN ('closed','rejected'))::int AS unassigned,
              count(*)::int AS total
         FROM reports`)).rows[0];
    const weekly = (await q(
      `SELECT to_char(date_trunc('week', created_at), 'YYYY-MM-DD') AS week, count(*)::int n FROM reports
        WHERE created_at > now() - interval '12 weeks' GROUP BY 1 ORDER BY 1`)).rows;
    const pending = (await q(`SELECT kind, count(*)::int n FROM approvals WHERE state='pending' GROUP BY kind`)).rows;
    const deletions = (await q<{ n: number }>(`SELECT count(*)::int n FROM deletion_requests WHERE state='pending'`)).rows[0].n;
    return { byCategory: await by('category'), byRegion: await by('region'), byStatus: await by('status'), ...avg, weekly, pendingApprovals: pending, pendingDeletions: deletions };
  });
}
