import { test, expect } from '@playwright/test';

test('360 px: нет горизонтальной прокрутки, нижняя панель действий, статичная иллюстрация', async ({ page }) => {
  for (const path of ['/', '/report', '/status', '/stats']) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Меню' }).last().getByRole('link', { name: 'Подать обращение' })).toBeVisible();
  await expect(page.locator('.ribbon-off')).toHaveCount(1);
});
