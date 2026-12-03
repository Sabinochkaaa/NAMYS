import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Голосовой помощник. Модель распознавания (~45 МБ) в репозиторий не входит: тест запускается,
 * если она лежит в web/public/models/vosk-ru.tar.gz (в CI её можно скачать скриптом). Микрофон — поддельный.
 */
const MODEL = path.resolve('web/public/models/vosk-ru.tar.gz');
test.skip(!fs.existsSync(MODEL), 'нет модели распознавания');
test.use({ permissions: ['microphone'], launchOptions: { executablePath: process.env.CHROME_PATH || undefined, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });

async function waitPrompt(page: Page, re: RegExp) {
  await expect(page.locator('.voice-prompt')).toHaveText(re, { timeout: 30000 });
  await expect(page.locator('.voice b')).toHaveText('Слушаю', { timeout: 30000 });
}
const say = (page: Page, text: string) => page.evaluate((s) => (window as unknown as { __namysVoiceInput: (s: string) => void }).__namysVoiceInput(s), text);

test('голосом: «подать обращение» → категория, регион, описание, согласие → отправлено, код продиктован', async ({ page }) => {
  test.setTimeout(240000);
  await page.goto('/');
  await page.getByRole('button', { name: /Доступность/ }).click();
  await page.getByRole('switch', { name: /Голосовой помощник/ }).click();
  await waitPrompt(page, /своими словами/);
  await say(page, 'балам помоги мне написать заявление');
  await waitPrompt(page, /Что произошло/);
  await expect(page).toHaveURL(/\/report/);
  await say(page, 'взятка');
  await waitPrompt(page, /каком регионе/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Расскажите суть');
  await say(page, 'карагандинская область');
  await waitPrompt(page, /Какая организация/);
  await expect(page.getByLabel('Регион')).toHaveValue('karaganda');
  await say(page, 'акимат района');
  await waitPrompt(page, /Город или район/);
  await say(page, 'пропустить');
  await waitPrompt(page, /Когда это было/);
  await say(page, 'в марте этого года');
  await waitPrompt(page, /опишите, что произошло/);
  await say(page, 'сотрудник акимата потребовал деньги за выдачу справки');
  await say(page, 'сказал что без оплаты документ не подпишет и назвал сумму');
  await say(page, 'готово');
  await waitPrompt(page, /Вот что я записала/);
  await expect(page.getByLabel('Описание')).toHaveValue(/Сотрудник акимата потребовал деньги/);
  await say(page, 'дальше');
  await waitPrompt(page, /Кто участвовал/);
  await say(page, 'пропустить');
  await waitPrompt(page, /приложить вручную/);
  await say(page, 'дальше');
  await waitPrompt(page, /скажите «согласен»/);
  await say(page, 'согласен');
  await waitPrompt(page, /Скажите «отправить»/);
  await say(page, 'отправить');
  await expect(page.locator('.voice-prompt')).toHaveText(/Обращение отправлено|Код обращения|Секретная фраза/, { timeout: 120000 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Обращение отправлено', { timeout: 30000 });
});
