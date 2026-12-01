import { OfficialStats } from '../components/OfficialStats';

/** Публичная статистика MVP — только официальные открытые данные. Обезличенная статистика NAMYS — этап 3 (ТЗ v2.0, п. 2). */
export default function Stats() {
  return <OfficialStats standalone />;
}
