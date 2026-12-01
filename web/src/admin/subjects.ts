/**
 * Поиск повторяющихся фигурантов: одни и те же лица или организации в разных обращениях.
 * Работает только в браузере сотрудника по расшифрованным текстам — сервер имён не видит.
 * Сопоставление нечёткое (триграммы), чтобы «Ахметов Б., терапевт» и «терапевт Ахметов» совпали.
 */
export interface SubjectInput { id: string; code: string; region: string; category: string; status: string; created_at: string; persons?: string; org?: string }
export interface Cluster { kind: 'person' | 'org'; label: string; variants: string[]; reports: SubjectInput[] }

const STOP = new Set(['и', 'в', 'на', 'по', 'г', 'гор', 'ул', 'кабинет', 'каб', 'тоо', 'ао', 'гу', 'кгу', 'кгп', 'на', 'пхв', 'номер', 'no', 'n']);

export function normalize(s: string) {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[«»"'.,;:()№#\-–—/\\]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function tokens(s: string) {
  return normalize(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w));
}

function trigrams(s: string) {
  const t = ` ${tokens(s).sort().join(' ')} `;
  const set = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) set.add(t.slice(i, i + 3));
  return set;
}

export function similarity(a: string, b: string) {
  const A = trigrams(a), B = trigrams(b);
  if (A.size < 3 || B.size < 3) return 0;
  let inter = 0;
  A.forEach((x) => { if (B.has(x)) inter++; });
  return inter / Math.min(A.size, B.size);
}

/** Разбиваем поле «причастные лица» на отдельных людей: «врач Иванов; медсестра Петрова» */
function splitPersons(s: string) {
  return s.split(/[;\n]|,\s*(?=[А-ЯЁӘҒҚҢӨҰҮҺІA-Z])/).map((x) => x.trim()).filter((x) => tokens(x).length > 0);
}

export function findClusters(items: SubjectInput[], threshold = 0.72): Cluster[] {
  const out: Cluster[] = [];
  for (const kind of ['person', 'org'] as const) {
    const mentions: { text: string; item: SubjectInput }[] = [];
    for (const it of items) {
      const src = kind === 'person' ? it.persons : it.org;
      if (!src) continue;
      for (const m of kind === 'person' ? splitPersons(src) : [src]) mentions.push({ text: m, item: it });
    }
    // union-find по похожести
    const parent = mentions.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < mentions.length; i++) {
      for (let j = i + 1; j < mentions.length; j++) {
        if (mentions[i].item.id === mentions[j].item.id) continue;
        if (similarity(mentions[i].text, mentions[j].text) >= threshold) parent[find(i)] = find(j);
      }
    }
    const groups = new Map<number, typeof mentions>();
    mentions.forEach((m, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), m]); });
    for (const g of groups.values()) {
      const reports = [...new Map(g.map((m) => [m.item.id, m.item])).values()];
      if (reports.length < 2) continue;
      const variants = [...new Set(g.map((m) => m.text))];
      const label = variants.sort((a, b) => b.length - a.length)[0];
      out.push({ kind, label, variants, reports: reports.sort((a, b) => b.created_at.localeCompare(a.created_at)) });
    }
  }
  return out.sort((a, b) => b.reports.length - a.reports.length);
}
