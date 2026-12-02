import { test, expect } from '@playwright/test';
import { trackThirdParty } from './helpers';

type Dbg = { head: number; items: number; quality: string; balance: number; rope?: boolean; ropeDistance?: number; seamOpen?: boolean };
const dbg = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __relief?: { debugState(): Dbg } }).__relief?.debugState() ?? null);

test('RELIEF: открывается из меню, физика работает, предметы появляются, ошибок нет', async ({ page, baseURL }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const foreign = trackThirdParty(page, baseURL!);
  const apiCalls: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) apiCalls.push(u.pathname); });

  await page.goto('/');
  await page.getByRole('navigation').getByRole('link', { name: 'Антистресс' }).first().click();
  await expect(page).toHaveURL(/\/relief/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('NAMYS RELIEF');
  await expect(page.locator('.relief-host canvas')).toBeVisible();

  // Персонаж падает под гравитацией и стоит на полу
  await page.waitForTimeout(1500);
  const a = await dbg(page);
  expect(a).not.toBeNull();
  expect(a!.head).toBeGreaterThan(0.5);

  // Инструменты: каждый предмет реально добавляет тело в физический мир
  for (const name of ['Подушка', 'Уточка', 'Мяч-попрыгун', 'Кубики']) {
    await page.getByRole('toolbar').getByRole('button', { name }).click();
    await page.getByRole('button', { name: 'Применить к персонажу' }).click();
  }
  await page.waitForTimeout(400);
  expect((await dbg(page))!.items).toBeGreaterThanOrEqual(4);

  // Открытие декоративного шва выпускает физические хлопковые комочки.
  await page.getByRole('toolbar').getByRole('button', { name: 'Открыть шов' }).click();
  await page.getByRole('button', { name: 'Применить к персонажу' }).click();
  await page.waitForTimeout(300);
  expect((await dbg(page))!.items).toBeGreaterThanOrEqual(10);
  expect((await dbg(page))!.seamOpen).toBe(true);

  await page.getByRole('toolbar').getByRole('button', { name: 'Верёвка' }).click();
  await page.getByRole('button', { name: 'Применить к персонажу' }).click();
  await page.waitForTimeout(500);
  expect((await dbg(page))!.rope).toBe(true);
  expect((await dbg(page))!.ropeDistance).toBeLessThan(0.7);
  await page.getByRole('toolbar').getByRole('button', { name: 'Верёвка' }).click();
  await page.getByRole('button', { name: 'Применить к персонажу' }).click();
  expect((await dbg(page))!.rope).toBe(false);

  // Сброс сцены
  await page.getByRole('button', { name: 'Сбросить сцену' }).click();
  await page.waitForTimeout(300);
  expect((await dbg(page))!.items).toBe(0);

  await page.getByRole('tab', { name: 'Лаборатория эффектов' }).click();
  await expect(page.getByRole('heading', { name: 'Лаборатория эффектов' })).toBeVisible();
  await page.getByRole('button', { name: 'Взрыв конфетти' }).click();

  // Лаборатория: ползунки на месте
  await page.getByRole('tab', { name: 'Лаборатория физики' }).click();
  await page.getByRole('button', { name: 'Невесомость' }).click();
  await expect(page.getByText('Гравитация: 0.0')).toBeVisible();

  // Игра не обращается к API обращений: допустим только /api/v1/relief/*
  expect(apiCalls.filter((p) => !p.startsWith('/api/v1/relief/') && !p.startsWith('/api/v1/config'))).toEqual([]);
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});

test('RELIEF: создатель персонажа, шаблон и честный демо-режим ИИ', async ({ page }) => {
  await page.goto('/relief');
  await page.getByRole('tab', { name: 'Создать персонажа' }).click();
  await page.getByRole('button', { name: 'Бип' }).click();
  await expect(page.locator('.relief-card b')).toHaveText('Бип');

  // Без ключа на сервере — явная пометка, кнопка ИИ не показывается как рабочая
  await expect(page.getByText('ИИ-генерация изображений на этом сервере не подключена')).toBeVisible();

  // Локальная сборка по описанию
  await page.getByLabel('Описание персонажа').fill('весёлый медвежонок в очках и короне');
  await page.getByRole('button', { name: 'Собрать по описанию (локально, без ИИ)' }).click();
  await expect(page.getByLabel('Тип')).toHaveValue('bear');
  await expect(page.getByLabel('Головной убор')).toHaveValue('crown');
});

test('RELIEF API: без ключа 503, реальные люди отклоняются, согласие обязательно', async ({ request }) => {
  const s = await request.get('/api/v1/relief/ai');
  expect(await s.json()).toMatchObject({ enabled: false });
  const r = await request.post('/api/v1/relief/generate', { data: { description: 'милый котик', style: 'soft', consent: true } });
  expect(r.status()).toBe(503);
  const noConsent = await request.post('/api/v1/relief/generate', { data: { description: 'милый котик', style: 'soft' } });
  expect(noConsent.status()).toBe(400);
});

test('RELIEF API: описание реального должностного лица отклоняется даже без ключа', async ({ request }) => {
  const r = await request.post('/api/v1/relief/generate', { data: { description: 'аким города в костюме', style: 'soft', consent: true } });
  expect(r.status()).toBe(422);
});

test('RELIEF API: «Имя Фамилия» реального вида отклоняется', async ({ request }) => {
  const r = await request.post('/api/v1/relief/generate', { data: { description: 'Иван Петров в синем костюме', style: 'soft', consent: true } });
  expect(r.status()).toBe(422);
});

test('RELIEF: face photo is applied locally and can be removed without upload', async ({ page }) => {
  const apiCalls:string[]=[];
  page.on('request',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/api/'))apiCalls.push(u.pathname);});
  await page.goto('/relief');
  await page.getByRole('tab',{name:'Создать персонажа'}).click();
  await page.locator('input[type=file]').setInputFiles({name:'face.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/S9sAAAAASUVORK5CYII=','base64')});
  await expect(page.locator('.face-preview img')).toBeVisible();
  await page.getByRole('tab',{name:'Свободная игра'}).click();
  await page.getByRole('tab',{name:'Создать персонажа'}).click();
  await expect(page.locator('.face-preview img')).toBeVisible();
  await page.getByRole('button',{name:'Убрать фото'}).click();
  await expect(page.locator('.face-preview')).toHaveCount(0);
  expect(apiCalls.filter(p=>p.includes('relief/generate'))).toEqual([]);
});

test('RELIEF: FACE ARENA запускает физическую волну и сохраняет локальное фото-лицо', async ({ page }) => {
  await page.goto('/relief');
  await page.getByRole('tab', { name: 'FACE ARENA' }).click();
  await expect(page.getByRole('heading', { name: 'Арена столкновений' })).toBeVisible();
  await page.getByRole('button', { name: 'УДАРНАЯ ВОЛНА' }).click();
  await page.waitForTimeout(150);
  const state = await dbg(page);
  expect(state).not.toBeNull();
  expect(state!.items).toBeGreaterThanOrEqual(4);
  await page.getByRole('button', { name: 'Настроить лицо' }).click();
  await expect(page.getByRole('tab', { name: 'Создать персонажа' })).toHaveAttribute('aria-selected', 'true');
});

test('RELIEF: BLUE ARENA target range opens and photo action leads to creator', async ({ page }) => {
  await page.goto('/relief');
  await page.getByRole('tab', { name: 'BLUE ARENA' }).click();
  await expect(page.getByRole('heading', { name: 'Тир и дартс' })).toBeVisible();
  await expect(page.getByText('ОЧКИ')).toBeVisible();
  await page.getByRole('button', { name: 'Загрузить фото лица' }).click();
  await expect(page.getByRole('tab', { name: 'Создать персонажа' })).toHaveAttribute('aria-selected', 'true');
});
