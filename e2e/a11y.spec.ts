import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('«Плохо вижу» — одно нажатие: крупно, контрастно, кнопка «Прочитать вслух», без следов на устройстве', async ({ page }) => {
  await page.goto('/');
  const see = page.getByRole('button', { name: 'Плохо вижу' });
  await see.click();
  await expect(see).toHaveAttribute('aria-pressed', 'true');
  const cls = await page.evaluate(() => document.documentElement.className);
  expect(cls).toContain('a11y-big');
  expect(cls).toContain('a11y-contrast');
  await expect(page.getByRole('region', { name: 'Озвучка страницы' }).getByRole('button', { name: /Прочитать вслух/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
  await see.click();
  expect(await page.evaluate(() => document.documentElement.className)).not.toContain('a11y-big');
});

test('«Плохо слышу» — простой язык с картинками на главной и в форме', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Плохо слышу' }).click();
  await expect(page.getByRole('heading', { name: 'Как подать — по-простому' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Подать обращение' }).first().click();
  await expect(page.getByRole('heading', { name: 'Как подать — по-простому' })).toBeVisible();
});
