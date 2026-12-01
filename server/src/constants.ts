export const CATEGORIES = ['bribe', 'extortion', 'abuse', 'misuse_funds', 'conflict', 'procurement', 'other'] as const;
export const SPHERES = ['education', 'health', 'police', 'akimat', 'court', 'housing', 'business', 'other'] as const;
// 17 областей и 3 города республиканского значения (Бюро национальной статистики, 1 января 2026)
export const REGIONS = [
  'astana', 'almaty_city', 'shymkent',
  'abai', 'akmola', 'aktobe', 'almaty_region', 'atyrau', 'east_kz', 'zhambyl', 'zhetisu', 'west_kz',
  'karaganda', 'kostanay', 'kyzylorda', 'mangystau', 'pavlodar', 'north_kz', 'turkestan', 'ulytau',
] as const;
export const STATUSES = ['received', 'in_review', 'need_info', 'transferred', 'resolved', 'closed', 'rejected'] as const;
export const FINAL_STATUSES = ['resolved', 'closed', 'rejected'];
export const TAGS = ['urgent', 'evidence', 'duplicate', 'spam'] as const;
export const ANONYMITY = ['anonymous', 'confidential', 'open'] as const;
export const CODE_RE = /^NMS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;
