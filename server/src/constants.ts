export const CATEGORIES = ['bribe', 'extortion', 'abuse', 'misuse_funds', 'conflict', 'procurement', 'other'] as const;
export const SPHERES = ['education', 'health', 'police', 'akimat', 'court', 'housing', 'business', 'other'] as const;
// 17 областей, 3 города республиканского значения и «Не знаю / не уверен» (ТЗ v2.0, п. 4.2)
export const REGIONS = [
  'astana', 'almaty_city', 'shymkent',
  'abai', 'akmola', 'aktobe', 'almaty_region', 'atyrau', 'east_kz', 'zhambyl', 'zhetisu', 'west_kz',
  'karaganda', 'kostanay', 'kyzylorda', 'mangystau', 'pavlodar', 'north_kz', 'turkestan', 'ulytau', 'unknown',
] as const;
export const ANONYMITY = ['anonymous', 'confidential', 'open'] as const;
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const TAGS = ['urgent', 'evidence', 'duplicate', 'spam'] as const;
export const CODE_RE = /^NMS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;

/** Версия текста согласий; меняется вместе с юридически утверждёнными формулировками */
export const CONSENT_VERSION = '2026-12-draft-1';

export const STATUSES = [
  'received', 'initial_review', 'need_info', 'evidence_review', 'transfer_prep', 'transferred', 'result', 'closed', 'rejected',
] as const;
export type Status = (typeof STATUSES)[number];
export const FINAL_STATUSES: readonly string[] = ['closed', 'rejected'];

export const ROLES = ['admin', 'moderator', 'lawyer', 'auditor'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Матрица переходов (ТЗ v2.0, п. 4.5). Для каждого перехода: кто может, нужна ли причина из справочника,
 * обязателен ли комментарий заявителю. Перевод в «Передано» здесь отсутствует намеренно —
 * он выполняется только модулем передачи после TransferRecord и подтверждения вторым сотрудником.
 */
export interface Transition { to: Status; roles: Role[]; reason?: 'reject_reason' | 'close_reason'; externalMessage: boolean }
export const TRANSITIONS: Record<Status, Transition[]> = {
  received: [
    { to: 'initial_review', roles: ['moderator', 'lawyer'], externalMessage: false },
    { to: 'rejected', roles: ['moderator', 'lawyer'], reason: 'reject_reason', externalMessage: true },
  ],
  initial_review: [
    { to: 'need_info', roles: ['moderator', 'lawyer'], externalMessage: true },
    { to: 'evidence_review', roles: ['moderator', 'lawyer'], externalMessage: false },
    { to: 'rejected', roles: ['moderator', 'lawyer'], reason: 'reject_reason', externalMessage: true },
    { to: 'closed', roles: ['moderator', 'lawyer'], reason: 'close_reason', externalMessage: true },
  ],
  need_info: [
    { to: 'initial_review', roles: ['moderator', 'lawyer'], externalMessage: false },
    { to: 'evidence_review', roles: ['moderator', 'lawyer'], externalMessage: false },
    { to: 'closed', roles: ['moderator', 'lawyer'], reason: 'close_reason', externalMessage: true },
    { to: 'rejected', roles: ['moderator', 'lawyer'], reason: 'reject_reason', externalMessage: true },
  ],
  evidence_review: [
    { to: 'need_info', roles: ['moderator', 'lawyer'], externalMessage: true },
    { to: 'transfer_prep', roles: ['lawyer'], externalMessage: false },
    { to: 'rejected', roles: ['moderator', 'lawyer'], reason: 'reject_reason', externalMessage: true },
    { to: 'closed', roles: ['moderator', 'lawyer'], reason: 'close_reason', externalMessage: true },
  ],
  transfer_prep: [
    { to: 'evidence_review', roles: ['lawyer'], externalMessage: false },
    { to: 'closed', roles: ['lawyer'], reason: 'close_reason', externalMessage: true },
  ],
  transferred: [
    { to: 'result', roles: ['lawyer'], externalMessage: true },
    { to: 'closed', roles: ['lawyer'], reason: 'close_reason', externalMessage: true },
  ],
  result: [{ to: 'closed', roles: ['lawyer'], reason: 'close_reason', externalMessage: true }],
  closed: [],
  rejected: [],
};

export function findTransition(from: string, to: string, role: Role): Transition | null {
  const t = TRANSITIONS[from as Status]?.find((x) => x.to === to);
  return t && t.roles.includes(role) ? t : null;
}

/**
 * Права ролей (ТЗ v2.0, п. 3). Права на содержимое дела дополнительно требуют назначения на дело.
 * Администратор управляет людьми и настройками, но не читает дела; аудитор — журнал и согласования.
 */
export const PERMISSIONS = {
  'queue.metadata': ['admin', 'auditor'],
  'case.assign': ['admin'],
  'case.content': ['moderator', 'lawyer'],
  'case.status': ['moderator', 'lawyer'],
  'case.message': ['moderator', 'lawyer'],
  'case.note': ['moderator', 'lawyer'],
  'case.priority': ['moderator', 'lawyer'],
  'transfer.prepare': ['lawyer'],
  'transfer.approve': ['lawyer', 'auditor'],
  'transfer.record': ['lawyer'],
  'vault.request': ['lawyer'],
  'vault.approve': ['auditor'],
  'hold.manage': ['lawyer'],
  'deletion.decide': ['lawyer'],
  'staff.manage': ['admin'],
  'reference.manage': ['admin'],
  'templates.manage': ['admin', 'lawyer'],
  'audit.read': ['admin', 'auditor'],
  'keys.manage': ['admin'],
  'stats.read': ['admin', 'auditor', 'moderator', 'lawyer'],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;
export const can = (role: Role, p: Permission) => (PERMISSIONS[p] as readonly Role[]).includes(role);

/** Цель первой реакции — 3 рабочих дня (сб/вс пропускаются; праздники РК — открытый вопрос, см. ADR-0008) */
export function addBusinessDays(from: Date, days: number) {
  const d = new Date(from);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}
