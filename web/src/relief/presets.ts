import { DEFAULT_CHARACTER, type CharacterParams } from './character';
import type { ToolId } from './engine';

/* Оригинальные шаблоны NAMYS RELIEF. Все персонажи вымышленные. */
export const TEMPLATES: CharacterParams[] = [
  DEFAULT_CHARACTER,
  { ...DEFAULT_CHARACTER, name: 'Бөпе', species: 'bear', skin: '#E9C8A8', hairColor: '#B98B6A', outfit: '#9FD8D3', accent: '#FFFFFF', pants: '#F3E19A', shoes: '#F4B6B9', hair: 'none' },
  { ...DEFAULT_CHARACTER, name: 'Бип', species: 'robot', outfit: '#211747', accent: '#36B3AE', pants: '#5B5E7A', shoes: '#36B3AE', expression: 'neutral', hair: 'none' },
  { ...DEFAULT_CHARACTER, name: 'Мия', species: 'cat', skin: '#F7E7D7', hairColor: '#F2A65A', outfit: '#B6A8F0', accent: '#FFE08A', pants: '#EFE9DD', shoes: '#211747', hair: 'none' },
  { ...DEFAULT_CHARACTER, name: 'Жұлдыз', hair: 'bun', hairColor: '#3B2A2A', skin: '#E8B796', outfit: '#168B87', accent: '#F3E19A', pants: '#211747', shoes: '#F4B6B9', hat: 'crown' },
  { ...DEFAULT_CHARACTER, name: 'Тыныш', hair: 'spiky', hairColor: '#211747', skin: '#F1C9A8', outfit: '#CFE3F2', accent: '#B88746', pants: '#5B5E7A', glasses: true, expression: 'neutral', style: 'clay' },
  { ...DEFAULT_CHARACTER, name: 'Плюша', species: 'cat', hair: 'curly', hairColor: '#D8783C', skin: '#F2C8A8', outfit: '#ECA9B8', accent: '#FFF0C7', pants: '#8DC8C3', shoes: '#F3E19A', expression: 'smile' },
  { ...DEFAULT_CHARACTER, name: 'Космо', species: 'robot', hair: 'none', skin: '#B9DDE2', outfit: '#433B74', accent: '#F3E19A', pants: '#9BB8D8', shoes: '#ECA9B8', expression: 'surprised' },
];

/** Подписи-«роли» — абстрактные источники стресса, а не должности реальных людей */
export const ROLES = ['none', 'deadline', 'monday', 'traffic', 'printer', 'inbox', 'queue', 'homework'] as const;

export interface ToolDef { id: ToolId; cat: 'soft' | 'toys' | 'tools' | 'physics' | 'fun' }
export const TOOLS: ToolDef[] = [
  { id: 'grab', cat: 'tools' },
  { id: 'pillow', cat: 'soft' },
  { id: 'plush', cat: 'soft' },
  { id: 'duck', cat: 'toys' },
  { id: 'ball', cat: 'toys' },
  { id: 'blocks', cat: 'toys' },
  { id: 'feather', cat: 'tools' },
  { id: 'bubbles', cat: 'tools' },
  { id: 'fan', cat: 'tools' },
  { id: 'trampoline', cat: 'physics' },
  { id: 'magnet', cat: 'physics' },
  { id: 'confetti', cat: 'fun' },
  { id: 'hearts', cat: 'fun' },
  { id: 'slowmo', cat: 'fun' },
  { id: 'seam', cat: 'tools' },
  { id: 'stretch', cat: 'tools' },
  { id: 'rope', cat: 'physics' },
  { id: 'squeeze', cat: 'tools' },
];

/**
 * Локальный конструктор по описанию: ключевые слова RU/KZ/EN → параметры персонажа.
 * Это НЕ искусственный интеллект, и интерфейс так и говорит. Работает без сети и без передачи текста.
 */
const COLORS: [RegExp, string][] = [
  [/розов|pink|қызғылт/i, '#F4B6B9'], [/голуб|синий|син|көк|blue/i, '#9FC7EA'], [/жёлт|желт|сары|yellow/i, '#F3E19A'],
  [/зелён|зелен|жасыл|green/i, '#A9D39B'], [/фиолет|сирен|күлгін|purple|violet/i, '#B6A8F0'], [/красн|қызыл|red/i, '#E86A6A'],
  [/оранж|қызғылт сары|orange/i, '#F2A65A'], [/чёрн|черн|қара|black/i, '#2A2638'], [/бел|ақ|white/i, '#F7F5F0'],
  [/бирюз|teal|көгілдір/i, '#36B3AE'], [/коричн|қоңыр|brown/i, '#9B6B4E'], [/сер|сұр|grey|gray/i, '#B9BCC6'],
];
export function paramsFromText(text: string, base: CharacterParams): CharacterParams {
  const t = text.toLowerCase();
  const p: CharacterParams = { ...base };
  const w = (re: string) => new RegExp(`(^|[^\\p{L}])(${re})`, 'u').test(t);
  if (w('медвед|медвеж|мишк|мишут|аю|bear|teddy')) p.species = 'bear';
  else if (w('кот|кош|мысық|cat|kitty')) p.species = 'cat';
  else if (/робот|robot|android/.test(t)) p.species = 'robot';
  else if (/ребён|ребен|девоч|мальч|человеч|бала|kid|child/.test(t)) p.species = 'kid';
  if (/кудр|бұйра|curly/.test(t)) p.hair = 'curly';
  else if (/пуч|түйін|bun/.test(t)) p.hair = 'bun';
  else if (/ёжик|ежик|колюч|тікен|spiky/.test(t)) p.hair = 'spiky';
  else if (/лыс|таз|bald|без волос/.test(t)) p.hair = 'none';
  else if (/коротк|қысқа|short/.test(t)) p.hair = 'short';
  if (/очк|көзілдірік|glasses/.test(t)) p.glasses = true;
  if (/корон|тәж|crown/.test(t)) p.hat = 'crown';
  else if (/кепк|cap/.test(t)) p.hat = 'cap';
  else if (/шапк|бөрік|beanie/.test(t)) p.hat = 'beanie';
  if (/удивл|таңғал|surpris/.test(t)) p.expression = 'surprised';
  else if (/сонн|ұйқы|sleep/.test(t)) p.expression = 'sleepy';
  else if (/серьёз|серьез|байсалды|serious/.test(t)) p.expression = 'neutral';
  else if (/смеш|хохоч|күл|laugh/.test(t)) p.expression = 'laugh';
  else if (/весел|улыб|көңілді|happy|smil/.test(t)) p.expression = 'smile';
  if (/пластилин|clay/.test(t)) p.style = 'clay';
  else if (/мульт|toon|cartoon/.test(t)) p.style = 'toon';
  else if (/мягк|плюш|жұмсақ|soft|plush/.test(t)) p.style = 'soft';
  // цвета: «волосы X», «куртка/одежда X», иначе первый цвет — одежда
  const colorAfter = (word: RegExp) => {
    const m = t.match(new RegExp(`(${word.source})[^.,;]{0,25}`, 'i'))?.[0] ?? '';
    return COLORS.find(([re]) => re.test(m))?.[1];
  };
  p.hairColor = colorAfter(/волос|причёс|шаш|hair/) ?? p.hairColor;
  p.outfit = colorAfter(/курт|одеж|кофт|худи|киім|jacket|shirt|hoodie/) ?? COLORS.find(([re]) => re.test(t))?.[1] ?? p.outfit;
  p.pants = colorAfter(/шорт|брюк|штан|шалбар|pants|shorts/) ?? p.pants;
  p.shoes = colorAfter(/обув|ботин|кроссов|аяқ киім|shoes|sneakers/) ?? p.shoes;
  return p;
}
