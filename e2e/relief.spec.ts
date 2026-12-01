import { test, expect } from '@playwright/test';
import { trackThirdParty } from './helpers';

test('RELIEF v2: 3D playground modes stay isolated from the reporting platform', async ({ page, baseURL }) => {
  const errors:string[]=[];
  const apiCalls:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  const foreign=trackThirdParty(page,baseURL!);
  page.on('request',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/api/'))apiCalls.push(u.pathname);});
  await page.goto('/relief');
  await expect(page.locator('main.relief-new')).toBeVisible();
  await expect(page.locator('.relief-canvas')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Choose a tool'})).toBeVisible();
  await page.getByRole('button',{name:'Open seams'}).click();
  await expect(page.getByRole('button',{name:'Open seams'})).toHaveClass(/selected/);
  await page.getByRole('button',{name:'EXPLOSION LAB'}).click();
  await expect(page.getByRole('heading',{name:'Explosion lab'})).toBeVisible();
  await page.getByRole('button',{name:'RELAX'}).click();
  await expect(page.getByRole('heading',{name:'Take a breath'})).toBeVisible();
  await page.getByRole('button',{name:'CREATE'}).click();
  await expect(page.getByRole('heading',{name:'Meet your plush'})).toBeVisible();
  await page.getByRole('button',{name:'BEEP'}).click();
  await expect(page.locator('.rn-nameplate')).toContainText('BEEP');
  await page.getByRole('button',{name:'PHYSICS LAB'}).click();
  await expect(page.getByRole('heading',{name:'Physics controls'})).toBeVisible();
  expect(apiCalls.filter(p=>!p.startsWith('/api/v1/relief/')&&!p.startsWith('/api/v1/config'))).toEqual([]);
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});

test('RELIEF v2: face photo is local and can be removed', async ({page})=>{
  const requests:string[]=[];
  page.on('request',r=>requests.push(r.url()));
  await page.goto('/relief');
  await page.getByRole('button',{name:'CREATE'}).click();
  await page.locator('input[type=file]').setInputFiles({
    name:'toy-face.png',
    mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/S9sAAAAASUVORK5CYII=','base64')
  });
  await expect(page.locator('.rn-face-preview')).toBeVisible();
  await page.getByRole('button',{name:'Remove face photo'}).click();
  await expect(page.locator('.rn-face-preview')).toHaveCount(0);
  expect(requests.filter(u=>u.includes('/api/')&&!u.includes('/api/v1/config'))).toEqual([]);
});
