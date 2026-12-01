import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q, tx } from '../db.js';
import { audit } from '../lib/audit.js';
import { notifyReporter } from '../lib/telegram.js';
import { route } from '../lib/openapi.js';
import { can } from '../constants.js';
import { STAFF, B64, ct, uuid } from './common.js';
import { caseAccess, requireFull, requirePerm, requireStepUp } from './iam.js';
import { refActive } from './reference.js';

/*
 * Transfer + Confidential Vault + Approvals (ТЗ v2.0, п. 3, 6.2, 8).
 * Принцип двух лиц: передачу и раскрытие контактов одобряет другой сотрудник после step-up.
 * Статус «Передано» ставится только записью факта передачи (дата, канал, исходящий номер) после одобрения.
 */
const VAULT_MINUTES = 30;

export async function transferRoutes(app: FastifyInstance) {
  // ---------- подготовка пакета ----------
  const PrepareIn = z.object({
    recipient: z.string().min(3).max(200),
    channel: z.string().regex(/^[a-z_]{2,40}$/),
    packageSha256: z.string().regex(/^[0-9a-f]{64}$/),
    manifest: z.object({
      files: z.array(z.object({ id: uuid, sha256: z.string().regex(/^[0-9a-f]{64}$/), mime: z.string().max(100), size: z.number().int() })).max(60),
      includesInternalNotes: z.literal(false),
      includesContacts: z.literal(false),
      normalizedFilesNotice: z.literal(true),
    }),
    leakCheck: z.literal(true),
    packageCt: z.string().regex(B64).max(14_000_000),
    keySealed: ct(400),
    iv: z.string().regex(B64).max(40),
  });
  route(app, { method: 'POST', url: `${STAFF}/cases/:id/transfers`, tag: 'Передача', summary: 'Подготовить пакет передачи и запросить одобрение второго сотрудника', auth: 'staff', body: PrepareIn, permission: 'transfer.prepare' },
    async (req, reply, b) => {
      const { id } = req.params as { id: string };
      const rep = await caseAccess(req, reply, id, 'transfer.prepare');
      if (!rep) return;
      if (rep.status !== 'transfer_prep') return reply.code(409).send({ error: 'wrong_status' });
      if (!refActive('channel', b.channel)) return reply.code(400).send({ error: 'invalid', fields: ['channel'] });
      // в манифесте должны быть ровно файлы этого дела с их хешами очищенных копий
      const files = await q<{ id: string; sha256_clean: string | null }>('SELECT id, sha256_clean FROM report_files WHERE report_id=$1', [id]);
      const known = new Map(files.rows.map((f) => [f.id, f.sha256_clean]));
      if (b.manifest.files.some((f) => known.get(f.id) !== f.sha256)) return reply.code(400).send({ error: 'manifest_mismatch' });
      const pending = await q(`SELECT 1 FROM transfer_records WHERE report_id=$1 AND state IN ('prepared','approved')`, [id]);
      if (pending.rowCount) return reply.code(409).send({ error: 'transfer_in_progress' });

      const tr = await tx(async (c) => {
        const t = await c.query<{ id: string }>(
          `INSERT INTO transfer_records(report_id, recipient, channel, package_sha256, manifest, leak_check, prepared_by, package_key_sealed, package_iv)
           VALUES ($1,$2,$3,$4,$5,true,$6,$7,$8) RETURNING id`,
          [id, b.recipient, b.channel, b.packageSha256, b.manifest, req.staff!.id, b.keySealed, b.iv],
        );
        await c.query('INSERT INTO transfer_packages(transfer_id, data) VALUES ($1,$2)', [t.rows[0].id, Buffer.from(b.packageCt, 'base64')]);
        const a = await c.query<{ id: string }>(
          `INSERT INTO approvals(kind, report_id, object_id, reason_code, requested_by) VALUES ('transfer',$1,$2,'transfer_package',$3) RETURNING id`,
          [id, t.rows[0].id, req.staff!.id],
        );
        await c.query('UPDATE transfer_records SET approval_id=$2 WHERE id=$1', [t.rows[0].id, a.rows[0].id]);
        return t.rows[0].id;
      });
      await audit(req.staff!, 'transfer.prepared', id, { transfer: tr, channel: b.channel, packageSha256: b.packageSha256, files: b.manifest.files.length });
      return { transferId: tr };
    }, { bodyLimit: 15_000_000 });

  // Пакет для предпросмотра: подготовивший юрист или юрист-согласующий. Аудитор одобряет по манифесту и хешам.
  route(app, { method: 'GET', url: `${STAFF}/transfers/:id/package`, tag: 'Передача', summary: 'Зашифрованный PDF-пакет для предпросмотра', auth: 'staff' }, async (req, reply) => {
    if (!(await requireFull(req, reply))) return;
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success || req.staff!.role !== 'lawyer') return reply.code(404).send({ error: 'not_found' });
    const t = await q(`SELECT t.report_id, t.package_key_sealed, t.package_iv, t.state, p.data FROM transfer_records t JOIN transfer_packages p ON p.transfer_id=t.id WHERE t.id=$1`, [id]);
    if (!t.rowCount) return reply.code(404).send({ error: 'not_found' });
    await audit(req.staff!, 'transfer.package_viewed', t.rows[0].report_id, { transfer: id });
    reply.header('x-key-sealed', t.rows[0].package_key_sealed).header('x-iv', t.rows[0].package_iv).header('cache-control', 'no-store').type('application/octet-stream');
    return reply.send(t.rows[0].data);
  });

  // ---------- очередь согласований ----------
  route(app, { method: 'GET', url: `${STAFF}/approvals`, tag: 'Согласования', summary: 'Ожидающие согласования, доступные текущей роли, и собственные запросы', auth: 'staff' }, async (req, reply) => {
    if (!(await requireFull(req, reply))) return;
    const role = req.staff!.role;
    const kinds = [can(role, 'transfer.approve') && 'transfer', can(role, 'vault.approve') && 'vault_access'].filter(Boolean);
    const r = await q(
      `SELECT a.id, a.kind, a.state, a.reason_code, a.created_at, a.decided_at, a.valid_until, a.report_id, a.object_id, rp.code AS report_code,
              rq.display_name AS requested_name, (a.requested_by = $2) AS mine,
              t.recipient, t.channel, t.package_sha256, t.manifest, t.leak_check
         FROM approvals a JOIN staff_users rq ON rq.id=a.requested_by
         LEFT JOIN reports rp ON rp.id=a.report_id
         LEFT JOIN transfer_records t ON t.id=a.object_id AND a.kind='transfer'
        WHERE (a.state='pending' AND a.kind = ANY($1) AND a.requested_by <> $2) OR a.requested_by = $2
        ORDER BY a.created_at DESC LIMIT 200`,
      [kinds, req.staff!.id],
    );
    return { approvals: r.rows };
  });

  route(app, { method: 'POST', url: `${STAFF}/approvals/:id/decide`, tag: 'Согласования', summary: 'Одобрить или отклонить (не свой запрос; step-up)', auth: 'staff', body: z.object({ decision: z.enum(['approve', 'reject']) }), stepUp: true },
    async (req, reply, b) => {
      if (!(await requireFull(req, reply))) return;
      const { id } = req.params as { id: string };
      if (!uuid.safeParse(id).success) return reply.code(404).send({ error: 'not_found' });
      const a = (await q('SELECT * FROM approvals WHERE id=$1', [id])).rows[0];
      if (!a || a.state !== 'pending') return reply.code(404).send({ error: 'not_found' });
      const perm = a.kind === 'transfer' ? 'transfer.approve' : a.kind === 'vault_access' ? 'vault.approve' : null;
      if (!perm || !can(req.staff!.role, perm)) return reply.code(403).send({ error: 'forbidden' });
      if (a.requested_by === req.staff!.id) return reply.code(403).send({ error: 'four_eyes' });
      if (!requireStepUp(req, reply)) return;
      const approved = b.decision === 'approve';
      await tx(async (c) => {
        await c.query(
          `UPDATE approvals SET state=$2, decided_by=$3, decided_at=now(), valid_until = CASE WHEN $4 THEN now() + ($5 || ' minutes')::interval ELSE NULL END WHERE id=$1`,
          [id, approved ? 'approved' : 'rejected', req.staff!.id, approved && a.kind === 'vault_access', String(VAULT_MINUTES)],
        );
        if (a.kind === 'transfer') await c.query(`UPDATE transfer_records SET state=$2 WHERE id=$1`, [a.object_id, approved ? 'approved' : 'rejected']);
      });
      await audit(req.staff!, `approval.${approved ? 'approved' : 'rejected'}`, a.report_id, { approval: id, kind: a.kind });
      return { ok: true };
    });

  // ---------- фиксация факта передачи ----------
  const SentIn = z.object({ sentOn: z.iso.date(), outgoingRef: z.string().max(100).optional(), ctOrg: ct(40_000), ctReporter: ct(40_000) });
  route(app, { method: 'POST', url: `${STAFF}/transfers/:id/sent`, tag: 'Передача', summary: 'Зафиксировать факт передачи → статус «Передано»', auth: 'staff', body: SentIn, permission: 'transfer.record', stepUp: true },
    async (req, reply, b) => {
      const { id } = req.params as { id: string };
      if (!uuid.safeParse(id).success) return reply.code(404).send({ error: 'not_found' });
      const t = (await q('SELECT * FROM transfer_records WHERE id=$1', [id])).rows[0];
      if (!t) return reply.code(404).send({ error: 'not_found' });
      const rep = await caseAccess(req, reply, t.report_id, 'transfer.record');
      if (!rep) return;
      if (t.state !== 'approved') return reply.code(409).send({ error: 'not_approved' });
      if (rep.status !== 'transfer_prep') return reply.code(409).send({ error: 'wrong_status' });
      if (new Date(b.sentOn) > new Date()) return reply.code(400).send({ error: 'date_in_future' });
      if (!requireStepUp(req, reply)) return;
      await tx(async (c) => {
        await c.query(`UPDATE transfer_records SET state='sent', sent_on=$2, outgoing_ref=$3, recorded_by=$4, recorded_at=now() WHERE id=$1`,
          [id, b.sentOn, b.outgoingRef ?? null, req.staff!.id]);
        await c.query(`UPDATE reports SET status='transferred', updated_at=now() WHERE id=$1`, [t.report_id]);
        await c.query(`INSERT INTO status_events(report_id, from_status, to_status, reason_code, staff_id, actor_role) VALUES ($1,'transfer_prep','transferred',$2,$3,$4)`,
          [t.report_id, t.channel, req.staff!.id, req.staff!.role]);
        await c.query(`INSERT INTO report_messages(report_id, author, kind, status, ct_org, ct_reporter, staff_id) VALUES ($1,'staff','status','transferred',$2,$3,$4)`,
          [t.report_id, b.ctOrg, b.ctReporter, req.staff!.id]);
      });
      await audit(req.staff!, 'transfer.sent', t.report_id, { transfer: id, channel: t.channel, ref: b.outgoingRef ?? null });
      await notifyReporter(t.report_id, rep.lang);
      return { ok: true };
    });

  route(app, { method: 'POST', url: `${STAFF}/transfers/:id/cancel`, tag: 'Передача', summary: 'Отменить подготовленную передачу', auth: 'staff', permission: 'transfer.prepare' }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) return reply.code(404).send({ error: 'not_found' });
    const t = (await q('SELECT * FROM transfer_records WHERE id=$1', [id])).rows[0];
    if (!t) return reply.code(404).send({ error: 'not_found' });
    if (!(await caseAccess(req, reply, t.report_id, 'transfer.prepare'))) return;
    if (!['prepared', 'approved'].includes(t.state)) return reply.code(409).send({ error: 'not_cancellable' });
    await q(`UPDATE transfer_records SET state='cancelled' WHERE id=$1`, [id]);
    await q(`UPDATE approvals SET state='expired' WHERE id=$1 AND state='pending'`, [t.approval_id]);
    await audit(req.staff!, 'transfer.cancelled', t.report_id, { transfer: id });
    return { ok: true };
  });

  // ---------- конфиденциальное хранилище контактов ----------
  const VaultReq = z.object({ reasonCode: z.enum(['clarify_with_reporter', 'protection_measures', 'authority_request']) });
  route(app, { method: 'POST', url: `${STAFF}/cases/:id/vault/request`, tag: 'Хранилище контактов', summary: 'Запросить доступ к контакту заявителя (одобряет аудитор)', auth: 'staff', body: VaultReq, permission: 'vault.request' },
    async (req, reply, b) => {
      const { id } = req.params as { id: string };
      const rep = await caseAccess(req, reply, id, 'vault.request');
      if (!rep) return;
      if (rep.anonymity === 'anonymous') return reply.code(409).send({ error: 'no_contact' });
      const open = await q(`SELECT 1 FROM approvals WHERE kind='vault_access' AND report_id=$1 AND requested_by=$2 AND (state='pending' OR (state='approved' AND valid_until>now()))`, [id, req.staff!.id]);
      if (open.rowCount) return reply.code(409).send({ error: 'already_requested' });
      await q(`INSERT INTO approvals(kind, report_id, reason_code, requested_by) VALUES ('vault_access',$1,$2,$3)`, [id, b.reasonCode, req.staff!.id]);
      await audit(req.staff!, 'vault.access_requested', id, { reason: b.reasonCode });
      return { ok: true };
    });

  route(app, { method: 'GET', url: `${STAFF}/cases/:id/vault`, tag: 'Хранилище контактов', summary: 'Получить зашифрованный контакт (только после одобрения, 30 минут)', auth: 'staff', permission: 'vault.request' },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const rep = await caseAccess(req, reply, id, 'vault.request');
      if (!rep) return;
      const ok = await q(`SELECT valid_until FROM approvals WHERE kind='vault_access' AND report_id=$1 AND requested_by=$2 AND state='approved' AND valid_until>now()`, [id, req.staff!.id]);
      if (!ok.rowCount) return reply.code(403).send({ error: 'approval_required' });
      const c = await q('SELECT contact_ct FROM report_contacts WHERE report_id=$1', [id]);
      await audit(req.staff!, 'vault.contact_read', id);
      return { contactCt: c.rows[0]?.contact_ct ?? null, validUntil: ok.rows[0].valid_until };
    });

  // ---------- legal hold и удаление ----------
  route(app, { method: 'POST', url: `${STAFF}/cases/:id/holds`, tag: 'Хранение и удаление', summary: 'Поставить legal hold (удаление и истечение срока блокируются)', auth: 'staff', body: z.object({ reasonCode: z.enum(['authority_request', 'pending_transfer', 'litigation', 'other']) }), permission: 'hold.manage' },
    async (req, reply, b) => {
      const { id } = req.params as { id: string };
      if (!(await caseAccess(req, reply, id, 'hold.manage'))) return;
      await q('INSERT INTO legal_holds(report_id, reason_code, set_by) VALUES ($1,$2,$3)', [id, b.reasonCode, req.staff!.id]);
      await audit(req.staff!, 'hold.set', id, { reason: b.reasonCode });
      return { ok: true };
    });
  route(app, { method: 'POST', url: `${STAFF}/holds/:id/release`, tag: 'Хранение и удаление', summary: 'Снять legal hold', auth: 'staff', permission: 'hold.manage', stepUp: true }, async (req, reply) => {
    if (!(await requirePerm(req, reply, 'hold.manage'))) return;
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) return reply.code(404).send({ error: 'not_found' });
    if (!requireStepUp(req, reply)) return;
    const h = await q(`UPDATE legal_holds SET released_at=now(), released_by=$2 WHERE id=$1 AND released_at IS NULL RETURNING report_id`, [id, req.staff!.id]);
    if (!h.rowCount) return reply.code(404).send({ error: 'not_found' });
    await audit(req.staff!, 'hold.released', h.rows[0].report_id, { hold: id });
    return { ok: true };
  });

  route(app, { method: 'GET', url: `${STAFF}/deletions`, tag: 'Хранение и удаление', summary: 'Запросы на удаление', auth: 'staff', permission: 'deletion.decide' }, async (req, reply) => {
    if (!(await requirePerm(req, reply, 'deletion.decide'))) return;
    const r = await q(
      `SELECT d.id, d.report_id, d.report_code, d.source, d.state, d.refuse_code, d.created_at, d.decided_at,
              EXISTS (SELECT 1 FROM legal_holds h WHERE h.report_id=d.report_id AND h.released_at IS NULL) AS on_hold
         FROM deletion_requests d ORDER BY (d.state='pending') DESC, d.created_at DESC LIMIT 200`);
    return { requests: r.rows };
  });

  route(app, { method: 'POST', url: `${STAFF}/deletions/:id/decide`, tag: 'Хранение и удаление', summary: 'Исполнить или мотивированно отказать (step-up)', auth: 'staff', body: z.object({ decision: z.enum(['complete', 'refuse']), refuseCode: z.enum(['legal_hold', 'transferred_legal_basis', 'other']).optional() }), permission: 'deletion.decide', stepUp: true },
    async (req, reply, b) => {
      if (!(await requirePerm(req, reply, 'deletion.decide'))) return;
      const { id } = req.params as { id: string };
      if (!uuid.safeParse(id).success) return reply.code(404).send({ error: 'not_found' });
      if (!requireStepUp(req, reply)) return;
      const d = (await q(`SELECT * FROM deletion_requests WHERE id=$1 AND state='pending'`, [id])).rows[0];
      if (!d) return reply.code(404).send({ error: 'not_found' });
      if (b.decision === 'refuse') {
        if (!b.refuseCode) return reply.code(400).send({ error: 'reason_required' });
        await q(`UPDATE deletion_requests SET state='refused', refuse_code=$2, decided_by=$3, decided_at=now() WHERE id=$1`, [id, b.refuseCode, req.staff!.id]);
        await audit(req.staff!, 'deletion.refused', d.report_id, { request: id, reason: b.refuseCode });
        return { ok: true };
      }
      const hold = await q(`SELECT 1 FROM legal_holds WHERE report_id=$1 AND released_at IS NULL`, [d.report_id]);
      if (hold.rowCount) return reply.code(409).send({ error: 'legal_hold' });
      await tx(async (c) => {
        await c.query(`UPDATE deletion_requests SET state='completed', decided_by=$2, decided_at=now() WHERE id=$1`, [id, req.staff!.id]);
        // каскадно удаляются тексты, файлы, переписка, контакты и подписка; журнал сохраняется без содержимого
        if (d.report_id) {
          await c.query('DELETE FROM legal_holds WHERE report_id=$1 AND released_at IS NOT NULL', [d.report_id]);
          await c.query('DELETE FROM reports WHERE id=$1', [d.report_id]);
        }
      });
      await audit(req.staff!, 'deletion.completed', null, { request: id });
      return { ok: true };
    });
}
