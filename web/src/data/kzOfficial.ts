/*
 * Официальная статистика коррупции в Казахстане — только опубликованные цифры с источником.
 * Это НЕ данные NAMYS: обращения на платформе считаются отдельно (с порогом k-анонимности).
 * Обновлять раз в год после выхода Национального доклада Антикоррупционной службы.
 */

export interface Source { title: string; url: string }

export const SOURCES = {
  regions2024: {
    title: 'Антикоррупционная служба РК, итоги 2024 года (Tengrinews.kz)',
    url: 'https://tengrinews.kz/kazakhstan_news/gde-v-kazahstane-chasche-vsego-dayut-i-berut-vzyatki-569168/',
  },
  trend: {
    title: 'Антикоррупционная служба РК (Azattyq Rýhy)',
    url: 'https://rus.azattyq-ruhy.kz/society/85846-bolshe-480-mlrd-tenge-ushcherba-v-kakikh-regionakh-kazakhstana-bolshe-korruptsionerov',
  },
  cpi: {
    title: 'Transparency International, Индекс восприятия коррупции 2025',
    url: 'https://www.transparency.org/en/cpi/2025',
  },
  awareness: {
    title: 'Ranking.kz, опрос 18 тыс. домохозяйств, 2025 (Azattyq Rýhy)',
    url: 'https://rus.azattyq-ruhy.kz/society/108253-osuzhdennykh-sotrudnikov-akimatov-stalo-bolshe-v-kazakhstane',
  },
  report2024: {
    title: 'Национальный доклад о противодействии коррупции за 2024 год',
    url: 'https://www.gov.kz/uploads/2025/7/1/d5df56d3422e418b6cc416716b72db93_original.207079.DOCX',
  },
} satisfies Record<string, Source>;

/** Коррупционные преступления, зарегистрированные в 2024 году, по регионам (сумма = 1015) */
export const REGION_2024: Record<string, number> = {
  astana: 155, shymkent: 89, almaty_region: 68, almaty_city: 66, abai: 54, east_kz: 53, pavlodar: 51,
  turkestan: 49, zhetisu: 49, karaganda: 47, zhambyl: 45, kyzylorda: 44, kostanay: 44, aktobe: 41,
  atyrau: 34, west_kz: 30, north_kz: 30, akmola: 24, mangystau: 22, ulytau: 20,
};

export const TOTAL_2024 = 1015;
export const TREND = [
  { year: 2022, n: 1118 },
  { year: 2023, n: 1099 },
  { year: 2024, n: 1015 },
];

/** Сферы и госорганы, 2024 (по стране; по регионам Антикор такую разбивку не публикует) */
export const SPHERES_2024: [key: string, n: number][] = [
  ['education', 154], ['agriculture', 63], ['health', 49], ['social', 48],
];
export const BODIES_2024: [key: string, n: number][] = [
  ['akimat', 223], ['quasi', 106], ['police', 102], ['minagri', 29], ['minfin', 28], ['mchs', 14],
];

export const FACTS = {
  liable2024: 988,        // привлечены к ответственности
  convicted2024: 914,     // осуждены
  damageBn: 486.1,        // ущерб, млрд тенге
  recoveredBn: 371.2,     // возмещено в 2024, млрд тенге
  cpiScore: 38, cpiRank: 96, cpiOf: 182, cpiPrev: 40,
  awarePct: 13, appliedPct: 0.8,
};
