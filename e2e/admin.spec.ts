import { test, expect } from '@playwright/test';
import { staffLogin, unlockKey, totp } from './helpers';

/*
 * AC-07, AC-08: вход с MFA, роли без избыточных прав, назначение, переходы статусов,
 * пакет передачи → одобрение вторым сотрудником (step-up) → запись факта → «Передано».
 */
test.describe.configure({ mode: 'serial' });

test('администратор видит метаданные очереди без содержимого и назначает юриста', async ({ page }) => {
  await staffLogin(page, 'admin@demo.namys.local');
  await expect(page.getByRole('heading', { name: 'Очередь обращений' })).toBeVisible();
  await expect(page.getByText('Содержимое видят только назначенные модераторы и юристы')).toBeVisible();
  const row = page.locator('tr', { hasText: 'NMS-DEMA-CASE-2345' });
  await expect(row.getByRole('link')).toHaveCount(0); // нет перехода к содержимому
  await row.getByRole('combobox').selectOption({ label: 'Юрист Демо (Юрист)' });
  await expect(page.getByText('Ответственный назначен')).toBeVisible();
  // фильтр «Не назначено» работает на сервере
  await page.getByRole('combobox', { name: 'Ответственный', exact: true }).selectOption('none');
  await expect(page.locator('tr', { hasText: 'NMS-DEMA-CASE-2345' })).toHaveCount(0);
});

test('юрист: статусы, пакет, затем аудитор одобряет со step-up, юрист фиксирует передачу', async ({ browser }) => {
  const law = await (await browser.newContext()).newPage();
  await staffLogin(law, 'lawyer@demo.namys.local');
  await unlockKey(law);
  await law.getByRole('link', { name: 'NMS-DEMA-CASE-2345' }).click();
  await expect(law.getByRole('heading', { name: 'NMS-DEMA-CASE-2345' })).toBeVisible();
  await expect(law.locator('.tabpanel')).toContainText('В вымышленной школе №0');

  for (const st of ['Первичная проверка', 'Проверка материалов', 'Готовится передача']) {
    await law.getByLabel('Новый статус').selectOption({ label: st });
    await law.getByRole('button', { name: 'Применить' }).click();
    await expect(law.locator('.case-meta .st')).toHaveText(st);
  }
  await law.getByRole('tab', { name: 'Передача' }).click();
  await law.getByLabel('Адресат').fill('Тестовый адресат (синтетика)');
  for (const cb of await law.getByRole('checkbox').all()) await cb.check();
  await law.getByRole('button', { name: 'Сформировать и отправить на одобрение' }).click();
  await expect(law.getByText('Пакет ожидает одобрения')).toBeVisible({ timeout: 60_000 });

  // аудитор: свой запрос одобрить нельзя — это чужой; step-up через модальное окно
  const aud = await (await browser.newContext()).newPage();
  await staffLogin(aud, 'auditor@demo.namys.local');
  await aud.getByRole('link', { name: 'Согласования' }).click();
  const card = aud.locator('.card', { hasText: 'NMS-DEMA-CASE-2345' });
  await expect(card).toContainText('Тестовый адресат');
  await card.getByRole('button', { name: 'Одобрить' }).click();
  await aud.getByLabel('Код 2FA').fill(await totp('auditor@demo.namys.local'));
  await aud.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  await expect(aud.getByText('Одобрено').first()).toBeVisible();
  // аудитор не может читать содержимое дела
  const forbidden = await aud.request.get('/api/v1/staff/cases');
  expect((await forbidden.json()).contentAccess).toBe(false);

  // юрист фиксирует факт передачи → «Передано»
  await law.goto('/admin');
  await unlockKey(law);
  await law.getByRole('link', { name: 'NMS-DEMA-CASE-2345' }).click();
  await law.getByRole('tab', { name: 'Передача' }).click();
  await law.getByLabel('Исходящий номер').fill('ИСХ-E2E-1');
  await law.locator('textarea').last().fill('Материалы переданы адресату (синтетика).');
  await law.getByRole('button', { name: /Зафиксировать/ }).click();
  await law.getByLabel('Код 2FA').fill(await totp('lawyer@demo.namys.local'));
  await law.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  await expect(law.getByText('Передача зафиксирована')).toBeVisible();
  await expect(law.locator('.case-meta .st')).toHaveText('Передано');

  // журнал: цепочка цела, события записаны
  await aud.getByRole('link', { name: 'Журнал' }).click();
  await expect(aud.getByText('Цепочка хешей цела')).toBeVisible();
  await expect(aud.getByText('Зафиксирована передача').first()).toBeVisible();
});

test('модератор не видит чужие дела и раздел сотрудников', async ({ page }) => {
  await staffLogin(page, 'moderator@demo.namys.local');
  await unlockKey(page);
  await expect(page.getByRole('link', { name: 'NMS-DEMA-CASE-2345' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Сотрудники' })).toHaveCount(0);
  const r = await page.request.get('/api/v1/staff/staff/x', { headers: { 'x-namys': '1' } });
  expect(r.status()).toBeGreaterThanOrEqual(400);
});
