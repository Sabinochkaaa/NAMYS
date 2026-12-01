import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { generate } from 'otplib';

export interface Seed { password: string; keyPassphrase: string; totp: Record<string, string>; reporter: { code: string; phrase: string } }
export const seed = (): Seed => JSON.parse(readFileSync(process.env.SEED_FILE!, 'utf8'));

/** Все запросы страницы должны уходить только на собственный origin (ТЗ v2.0, п. 7.2) */
export function trackThirdParty(page: Page, base: string) {
  const foreign: string[] = [];
  const origin = new URL(base).origin;
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')) foreign.push(u);
  });
  return foreign;
}

export async function staffLogin(page: Page, email: string) {
  const s = seed();
  await page.goto('/admin');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Пароль', { exact: true }).fill(s.password);
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByLabel('Код').fill(await generate({ secret: s.totp[email] }));
  await page.getByRole('button', { name: 'Подтвердить' }).click();
}

export async function unlockKey(page: Page) {
  const s = seed();
  await page.getByLabel('Пароль ключа обращений').fill(s.keyPassphrase);
  await page.getByRole('button', { name: 'Открыть' }).click();
  await expect(page.getByRole('heading', { name: 'Очередь обращений' })).toBeVisible({ timeout: 60_000 });
}

export async function totp(email: string) {
  return generate({ secret: seed().totp[email] });
}
