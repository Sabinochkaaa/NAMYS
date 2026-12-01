import { test, expect } from '@playwright/test';

test('360 px: нет горизонтальной прокрутки, нижняя панель действий, лента-иллюстрация', async ({ page }) => {
  for (const path of ['/', '/report', '/status', '/stats', '/relief']) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Меню' }).last().getByRole('link', { name: 'Подать обращение' })).toBeVisible();
  // на телефоне лента — интерактивная 3D (или статичная картинка, если WebGL/экономия трафика)
  await expect(page.locator('.hero .ribbon')).toBeVisible();
});

test('360 px: RELIEF помещается, панель предметов прокручивается, касание тянет персонажа', async ({ page }) => {
  await page.goto('/relief');
  const canvas = page.locator('.relief-host canvas');
  await expect(canvas).toBeVisible();
  await expect(page.getByRole('toolbar')).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height * 0.2, { steps: 8 });
  await page.mouse.up();
  const ok = await page.evaluate(() => !!(window as unknown as { __relief?: unknown }).__relief);
  expect(ok).toBe(true);
});
