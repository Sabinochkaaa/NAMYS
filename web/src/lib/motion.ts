/** Уважение к prefers-reduced-motion и экономии трафика (ТЗ v2.0, п. 11.4) */
export const prefersReducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Лёгкий режим: телефоны, экономия данных, слабые устройства — показываем статичную иллюстрацию вместо 3D */
export function preferStatic() {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  return prefersReducedMotion()
    || Boolean(nav.connection?.saveData)
    || (nav.deviceMemory !== undefined && nav.deviceMemory < 4)
    || matchMedia('(max-width: 760px), (pointer: coarse)').matches
    || document.documentElement.classList.contains('in-telegram');
}
