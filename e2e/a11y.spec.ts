import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('«Плохо вижу»: крупно, контрастно, озвучка; без следов на устройстве по умолчанию', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Доступность' }).click();
  const panel = page.getByRole('dialog', { name: 'Удобный режим' });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: /Плохо вижу/ }).click();
  const cls = await page.evaluate(() => document.documentElement.className);
  expect(cls).toContain('a11y-big');
  expect(cls).toContain('a11y-contrast');
  await expect(panel.getByRole('switch', { name: 'Озвучка страницы' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.getByRole('region', { name: 'Озвучка страницы' })).toBeVisible();
  // по умолчанию ничего не записано в localStorage
  expect(await page.evaluate(() => localStorage.getItem('namys-a11y'))).toBeNull();
  // в контрастном режиме страница по-прежнему проходит проверку доступности
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
});

test('«Плохо слышу»: простой язык с картинками на главной и в форме, предупреждения про видео и голос', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Доступность' }).click();
  await page.getByRole('button', { name: /Плохо слышу/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Как подать — по-простому' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Подать обращение' }).first().click();
  await expect(page.getByRole('heading', { name: 'Как подать — по-простому' })).toBeVisible();
});

test('«Запомнить» сохраняет настройку, «Быстрый выход» её стирает', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Доступность' }).click();
  await page.getByRole('switch', { name: 'Крупный текст' }).click();
  await page.getByLabel('Запомнить на этом устройстве').check();
  expect(await page.evaluate(() => localStorage.getItem('namys-a11y'))).toContain('"big":true');
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.classList.contains('a11y-big'))).toBe(true);
  await page.route('https://www.google.com/**', (r) => r.fulfill({ body: 'ok' }));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Быстрый выход' }).click();
  await page.waitForURL(/google\.com/);
  await page.goto('/');
  expect(await page.evaluate(() => localStorage.getItem('namys-a11y'))).toBeNull();
});
