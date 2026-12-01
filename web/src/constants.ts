// Справочники — те же ключи, что в server/src/constants.ts
export const CATEGORIES = ['bribe', 'extortion', 'abuse', 'conflict', 'misuse_funds', 'procurement', 'other'];
export const REGIONS = [
  'astana', 'almaty_city', 'shymkent',
  'abai', 'akmola', 'aktobe', 'almaty_region', 'atyrau', 'east_kz', 'zhambyl', 'zhetisu', 'west_kz',
  'karaganda', 'kostanay', 'kyzylorda', 'mangystau', 'pavlodar', 'north_kz', 'turkestan', 'ulytau', 'unknown',
];
export const STATUSES = ['received', 'initial_review', 'need_info', 'evidence_review', 'transfer_prep', 'transferred', 'result', 'closed', 'rejected'];
export const FINAL_STATUSES = ['closed', 'rejected'];
export const ACCEPT = '.jpg,.jpeg,.png,.heic,.heif,.mp4,.mov,.mp3,.m4a,.ogg,.pdf,.docx';
export const ALLOWED_EXT = /\.(jpe?g|png|heic|heif|mp4|mov|mp3|m4a|ogg|pdf|docx)$/i;
