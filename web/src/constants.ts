// Справочники — те же ключи, что в server/src/constants.ts
export const CATEGORIES = ['bribe', 'extortion', 'abuse', 'misuse_funds', 'conflict', 'procurement', 'other'];
export const SPHERES = ['education', 'health', 'police', 'akimat', 'court', 'housing', 'business', 'other'];
// 17 областей и 3 города республиканского значения
export const REGIONS = [
  'astana', 'almaty_city', 'shymkent',
  'abai', 'akmola', 'aktobe', 'almaty_region', 'atyrau', 'east_kz', 'zhambyl', 'zhetisu', 'west_kz',
  'karaganda', 'kostanay', 'kyzylorda', 'mangystau', 'pavlodar', 'north_kz', 'turkestan', 'ulytau',
];
export const STATUS_FLOW = ['received', 'in_review', 'need_info', 'transferred', 'resolved'];
export const FINAL_STATUSES = ['resolved', 'closed', 'rejected'];
