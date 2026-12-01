import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ru, type Dict } from './ru';
import { kk } from './kk';

/*
 * KZ/RU с первого релиза (ТЗ v2.0, п. 2). Выбор языка не сохраняется ни в cookies, ни в storage:
 * берётся из ?lang=, затем из языка браузера. Английский — этап 3, архитектура готова (добавить словарь).
 */
export type Lang = 'kk' | 'ru';
export type { Dict };
export const LANGS: { code: Lang; short: string; name: string }[] = [
  { code: 'kk', short: 'ҚАЗ', name: 'Қазақша' },
  { code: 'ru', short: 'РУС', name: 'Русский' },
];
const DICTS: Record<Lang, Dict> = { ru, kk };

function initialLang(): Lang {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'kk' || q === 'ru') return q;
  return (navigator.language ?? '').toLowerCase().startsWith('kk') ? 'kk' : 'ru';
}

const Ctx = createContext<{ t: Dict; lang: Lang; setLang: (l: Lang) => void }>({ t: ru, lang: 'ru', setLang: () => {} });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  return <Ctx.Provider value={{ t: DICTS[lang], lang, setLang }}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
