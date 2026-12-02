import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { trackThirdParty } from './helpers';

test('главная: KZ/RU, CTA, только собственный origin, нет пустых ссылок', async ({ page, baseURL }) => {
  const foreign = trackThirdParty(page, baseURL!);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Говорите правду. Мы не спросим, кто вы.');
  await expect(page.getByText('Тестовая версия — не отправляйте реальные обращения', { exact: false })).toBeVisible();
  // нет href="#" и пустых ссылок
  const bad = await page.locator('a[href="#"], a:not([href])').count();
  expect(bad).toBe(0);
  // все внутренние ссылки открываются
  const hrefs = await page.locator('a[href^="/"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')!))]);
  for (const h of hrefs) {
    const r = await page.request.get(h);
    expect(r.status(), h).toBeLessThan(400);
  }
  await page.getByRole('group', { name: 'Язык' }).getByRole('button', { name: 'ҚАЗ' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Шындықты айтыңыз. Кім екеніңізді сұрамаймыз.');
  await page.getByRole('main').getByRole('link', { name: 'Өтініш беру' }).first().click();
  await expect(page).toHaveURL(/\/report/);
  expect(foreign).toEqual([]);
});

test('официальная карта: выбор региона из списка показывает его данные', async ({ page }) => {
  await page.goto('/stats');
  await page.getByRole('button', { name: /г\. Шымкент/ }).click();
  const panel = page.locator('.of-panel');
  await expect(panel.getByRole('heading', { name: 'г. Шымкент' })).toBeVisible();
  await expect(panel).toContainText('89');
  await expect(panel).toContainText('2-е место из 20');
  await panel.getByRole('link', { name: 'Сообщить о случае в этом регионе' }).click();
  await expect(page).toHaveURL(/region=shymkent/);
});

test('быстрый выход уводит на нейтральный сайт и честно описан', async ({ page }) => {
  await page.route('https://www.google.com/**', (r) => r.fulfill({ status: 200, body: 'neutral' }));
  await page.goto('/report');
  await expect(page.getByRole('tooltip')).toHaveText(/Не удаляет историю браузера/);
  await page.getByRole('button', { name: 'Быстрый выход' }).click();
  await expect(page).toHaveURL(/google\.com/);
});

test('reduced motion: Фемида без эффектов, обычной картинкой', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', baseURL });
  const page = await ctx.newPage();
  await page.goto('/');
  await expect(page.locator('.stage.still .stage-figure img')).toBeVisible();
  expect(await page.locator('.stage-figure canvas').count()).toBe(0);
  await ctx.close();
});

test('Фемида: WebGL-проявление без прокрутки, картинка с нашего сервера', async ({ page }) => {
  const media: string[] = [];
  page.on('request', (r) => { if (/\/media\//.test(r.url())) media.push(new URL(r.url()).host); });
  await page.goto('/');
  // либо шейдер запустился (canvas.on), либо браузер без WebGL показал обычную картинку
  await expect(page.locator('.stage-figure canvas.on, .stage.still .stage-figure img')).toBeVisible({ timeout: 10000 });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(media.length).toBeGreaterThan(0);
  expect(new Set(media)).toEqual(new Set([new URL(page.url()).host]));
});

test('«О проекте»: регистрация отчёта в НЦГНТЭ и честная оговорка', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Меню' }).first().getByRole('link', { name: 'О проекте' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'О проекте' })).toBeVisible();
  await expect(page.getByText('114011/Инициативный-OT-24').first()).toBeVisible();
  await expect(page.getByText(/не государственный орган/).first()).toBeVisible();
});

for (const path of ['/', '/report', '/status', '/stats', '/about', '/limits', '/privacy', '/rules', '/help']) {
  test(`доступность WCAG 2.2 AA: ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForTimeout(800);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([]);
  });
}

test('клавиатура: пропуск к содержимому и видимый фокус', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Перейти к содержимому' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
  expect(outline).not.toBe('none');
});

test('заголовки безопасности и no-store', async ({ request }) => {
  const r = await request.get('/report');
  expect(r.headers()['cache-control']).toBe('no-store');
  expect(r.headers()['content-security-policy']).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(r.headers()['referrer-policy']).toBe('no-referrer');
});
