import { defineConfig, devices } from '@playwright/test';

/*
 * E2E (ТЗ v2.0, п. 16): запускается scripts/e2e.sh — он создаёт пустую БД, кладёт синтетические данные,
 * поднимает сервер и передаёт сюда BASE_URL и SEED_FILE. В CI браузер ставится `npx playwright install chromium`,
 * локально можно указать готовый Chromium через CHROME_PATH.
 */
const launchOptions = {
  args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
};
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:8080', trace: 'off', launchOptions, locale: 'ru-RU' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 }, launchOptions }, testIgnore: /mobile\.spec/ },
    { name: 'mobile-360', use: { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, launchOptions }, testMatch: /mobile\.spec/ },
  ],
});
