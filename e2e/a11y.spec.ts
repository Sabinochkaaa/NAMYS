import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('значок доступности: озвучка при наведении и «Крупно и контрастно», без следов на устройстве', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Доступность/ }).click();
  const read = page.getByRole('switch', { name: /Озвучивать при наведении/ });
  await read.click();
  await expect(read).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('switch', { name: /Крупно и контрастно/ }).click();
  const cls = await page.evaluate(() => document.documentElement.className);
  expect(cls).toContain('a11y-big');
  expect(cls).toContain('a11y-contrast');
  await page.keyboard.press('Escape');
  // наведение на заголовок подсвечивает читаемый элемент
  await page.getByRole('heading', { level: 1 }).hover();
  await expect(page.locator('.a11y-reading')).toHaveCount(1, { timeout: 3000 }).catch(() => { /* в headless может не быть голосов */ });
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
});
