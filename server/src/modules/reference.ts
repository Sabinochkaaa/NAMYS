import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q } from '../db.js';
import { route } from '../lib/openapi.js';
import { audit } from '../lib/audit.js';
import { STAFF, V1 } from './common.js';
import { requirePerm } from './iam.js';

/**
 * Справочники (ТЗ v2.0, п. 4.2): редактируются администратором, каждая правка увеличивает версию
 * и пишется в журнал. Ключи стабильны — меняются только подписи и активность.
 */
export interface RefItem { kind: string; key: string; label_ru: string; label_kk: string; active: boolean; sort: number; version: number }
let cache: RefItem[] = [];

export async function loadReference() {
  cache = (await q<RefItem>('SELECT kind, key, label_ru, label_kk, active, sort, version FROM reference_items ORDER BY kind, sort, key')).rows;
}
export const refActive = (kind: string, key: string) => cache.some((r) => r.kind === kind && r.key === key && r.active);
export const refLabel = (kind: string, key: string, lang: 'ru' | 'kk') => {
  const r = cache.find((x) => x.kind === kind && x.key === key);
  return r ? (lang === 'kk' ? r.label_kk : r.label_ru) : key;
};

export async function referenceRoutes(app: FastifyInstance) {
  await loadReference();

  route(app, { method: 'GET', url: `${V1}/reference`, tag: 'Справочники', summary: 'Активные справочники для формы (KZ/RU)', auth: 'none' }, async () => ({
    items: cache.filter((r) => r.active && ['category', 'sphere', 'region'].includes(r.kind)),
    version: Math.max(1, ...cache.map((r) => r.version)),
  }));

  route(app, { method: 'GET', url: `${STAFF}/reference`, tag: 'Справочники', summary: 'Все справочники, включая причины и каналы', auth: 'staff' }, async (req, reply) => {
    if (!req.staff) return reply.code(401).send({ error: 'unauthorized' });
    return { items: cache };
  });

  const RefIn = z.object({
    kind: z.enum(['category', 'sphere', 'region', 'reject_reason', 'close_reason', 'channel']),
    key: z.string().regex(/^[a-z_]{2,40}$/),
    labelRu: z.string().min(2).max(120),
    labelKk: z.string().min(2).max(120),
    active: z.boolean(),
  });
  route(app, { method: 'POST', url: `${STAFF}/reference`, tag: 'Справочники', summary: 'Изменить подпись или активность элемента справочника', auth: 'staff', body: RefIn, permission: 'reference.manage' },
    async (req, reply, b) => {
      if (!(await requirePerm(req, reply, 'reference.manage'))) return;
      // ключи категорий/регионов совпадают с кодом проверки; новые ключи разрешены только для сфер и причин
      const exists = cache.some((r) => r.kind === b.kind && r.key === b.key);
      if (!exists && ['category', 'region'].includes(b.kind)) return reply.code(400).send({ error: 'fixed_keys' });
      await q(
        `INSERT INTO reference_items(kind, key, label_ru, label_kk, active, sort) VALUES ($1,$2,$3,$4,$5, 100)
         ON CONFLICT (kind, key) DO UPDATE SET label_ru=EXCLUDED.label_ru, label_kk=EXCLUDED.label_kk, active=EXCLUDED.active,
           version=reference_items.version+1, updated_at=now()`,
        [b.kind, b.key, b.labelRu, b.labelKk, b.active],
      );
      await audit(req.staff!, 'reference.changed', null, { kind: b.kind, key: b.key, active: b.active });
      await loadReference();
      return { ok: true };
    });
}
