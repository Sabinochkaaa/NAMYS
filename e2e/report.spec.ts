import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

const DESC = 'СИНТЕТИЧЕСКИЕ ДАННЫЕ ДЛЯ E2E. В вымышленной организации за выдачу справки просят оплату на личную карту, без квитанции.';

test('подача с 3 файлами → код и фраза → вход → статус и чат (AC-01, AC-02)', async ({ page }) => {
  const img = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#2a6' } }).withExif({ IFD0: { Model: 'E2E Phone' } }).jpeg().toBuffer();
  const png = await sharp({ create: { width: 40, height: 40, channels: 4, background: '#fff' } }).png().toBuffer();
  const doc = await PDFDocument.create(); doc.addPage(); doc.setAuthor('E2E Author');
  const pdf = Buffer.from(await doc.save());

  await page.goto('/report');
  await page.getByRole('button', { name: 'Начать' }).click();

  // шаг 1: без выбора — ошибка рядом с полем
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(page.getByText('Выберите категорию')).toBeVisible();
  await page.getByRole('radio', { name: /Взятка/ }).check();
  await page.getByRole('button', { name: 'Продолжить' }).click();

  // шаг 2: короткое описание отклоняется, текст не теряется
  await page.getByLabel('Регион').selectOption('karaganda');
  await page.getByLabel('Описание').fill('коротко');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(page.getByText('Опишите ситуацию: от 50 до 5000 символов')).toBeVisible();
  await page.getByLabel('Описание').fill(DESC);
  await page.getByLabel('Город или населённый пункт').fill('Демо-город');
  await page.getByRole('button', { name: 'Продолжить' }).click();

  // шаг 3: файлы
  await page.locator('#f-files').setInputFiles([
    { name: 'IMG_0001_Иван.jpg', mimeType: 'image/jpeg', buffer: img },
    { name: 'screen.png', mimeType: 'image/png', buffer: png },
    { name: 'doc.pdf', mimeType: 'application/pdf', buffer: pdf },
  ]);
  await expect(page.locator('.files li')).toHaveCount(3);
  // возврат назад не теряет введённое
  await page.getByRole('button', { name: 'Назад' }).click();
  await expect(page.getByLabel('Описание')).toHaveValue(DESC);
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.getByRole('button', { name: 'Продолжить' }).click();

  // шаг 4: режим и предупреждение
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(page.getByText('Подтвердите предупреждение')).toBeVisible();
  await page.getByRole('checkbox', { name: /заведомо ложное сообщение/ }).check();
  await page.getByRole('button', { name: 'Продолжить' }).click();

  // сводка
  await expect(page.getByRole('heading', { name: 'Проверьте перед отправкой' })).toBeVisible();
  await expect(page.getByText('3 файла')).toBeVisible();
  await page.getByRole('button', { name: 'Отправить обращение' }).click();

  await expect(page.getByRole('heading', { name: 'Обращение отправлено' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Загружено файлов: 3 из 3')).toBeVisible({ timeout: 60_000 });
  const code = (await page.locator('.secret code').first().textContent())!.trim();
  const phrase = (await page.locator('.secret code').nth(1).textContent())!.trim();
  expect(code).toMatch(/^NMS-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
  expect(phrase.split(' ')).toHaveLength(6);

  // зашифрованная памятка
  await page.getByLabel('Пароль для памятки (от 8 символов)').fill('e2e-memo-password');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать', exact: true }).click();
  const memoPath = await (await dl).path();
  const memoText = readFileSync(memoPath!, 'utf8');
  expect(memoText).not.toContain(code);
  expect(memoText).not.toContain(phrase.split(' ')[0]);

  // нельзя уйти, не подтвердив сохранение
  await expect(page.getByRole('button', { name: 'Перейти к статусу' })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Я сохранил код и секретную фразу' }).check();
  await page.getByRole('button', { name: 'Перейти к статусу' }).click();

  // вход через памятку
  await page.getByText('Открыть памятку').click();
  await page.locator('input[type=file]').setInputFiles(memoPath);
  await page.getByLabel('Пароль памятки').fill('e2e-memo-password');
  await page.getByRole('button', { name: 'Расшифровать' }).click();
  await expect(page.getByRole('heading', { name: code })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.status-badge')).toHaveText('Получено');

  // чат
  await page.getByLabel('Сообщение').fill('Дополнение от заявителя (синтетика)');
  await page.getByRole('button', { name: 'Отправить' }).click();
  await expect(page.locator('.msg.me')).toContainText('Дополнение от заявителя');
  await expect(page.locator('.msg.me')).toContainText('Доставлено');

  // неверная фраза — понятная ошибка
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.getByLabel('Код обращения').fill(code);
  await page.getByLabel('Секретная фраза').fill('неверная фраза совсем не та');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('alert')).toHaveText('Неверный код или секретная фраза', { timeout: 60_000 });
});

test('спуфинг MIME отклоняется понятной ошибкой у файла', async ({ page }) => {
  await page.goto('/report');
  await page.getByRole('button', { name: 'Начать' }).click();
  await page.getByRole('radio', { name: /Другое/ }).check();
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.getByLabel('Регион').selectOption('unknown');
  await page.getByLabel('Описание').fill(DESC);
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.locator('#f-files').setInputFiles([{ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('<html><script>alert(1)</script></html>'.repeat(10)) }]);
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.getByRole('checkbox', { name: /заведомо ложное/ }).check();
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page.getByText(/Загружено файлов: 0 из 1/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/photo\.jpg: (формат не распознан|формат не поддерживается)/)).toBeVisible();
});
