import crypto from 'node:crypto';
import { tx } from '../db.js';

function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon((v as any)[k])]));
  return v;
}

export interface Actor { id: string; display_name: string }

/**
 * Запись в неизменяемый журнал (ТЗ 5). Каждая запись содержит хеш предыдущей:
 * удаление или правка строки в обход триггера ломает цепочку и обнаруживается проверкой.
 */
export async function audit(actor: Actor | null, action: string, reportId: string | null = null, details: Record<string, unknown> = {}) {
  await tx(async (c) => {
    await c.query('LOCK TABLE audit_log IN SHARE ROW EXCLUSIVE MODE');
    const prev = await c.query<{ hash: string }>('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1');
    const prevHash = prev.rows[0]?.hash ?? 'genesis';
    const createdAt = new Date().toISOString();
    const payload = JSON.stringify([prevHash, actor?.id ?? null, action, reportId, canon(details), createdAt]);
    const hash = crypto.createHash('sha256').update(payload).digest('hex');
    await c.query(
      `INSERT INTO audit_log(staff_id, staff_name, action, report_id, details, prev_hash, hash, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [actor?.id ?? null, actor?.display_name ?? 'system', action, reportId, details, prevHash, hash, createdAt],
    );
  });
}

export function verifyChain(rows: { staff_id: string | null; action: string; report_id: string | null; details: unknown; prev_hash: string; hash: string; created_at: Date }[]) {
  let prev = 'genesis';
  for (const r of rows) {
    if (r.prev_hash !== prev) return false;
    const payload = JSON.stringify([prev, r.staff_id, r.action, r.report_id, canon(r.details), new Date(r.created_at).toISOString()]);
    const h = crypto.createHash('sha256').update(payload).digest('hex');
    if (h !== r.hash) return false;
    prev = r.hash;
  }
  return true;
}
