import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { LatLng } from '@ride/domain';
import { createPilotWorld, type World } from '../integration/harness';

const OWNER_CODE = 'mmiliki-wa-jaribio-2026';
const SHOTS = process.env.E2E_SHOTS;
let w: World;
test.beforeAll(async () => { w = await createPilotWorld(OWNER_CODE, { WEB_DIST: resolve('dist-pilot/web') }, true); });
test.afterAll(async () => { await w.close(); });

async function phone(browser: Browser, app: string, at?: LatLng) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'sw-TZ', timezoneId: 'Africa/Dar_es_Salaam', ...(at ? { permissions: ['geolocation'], geolocation: { latitude: at.lat, longitude: at.lng, accuracy: 8 } } : {}) });
  const page = await context.newPage();
  await page.goto(`${w.base}/${app}/`);
  return page;
}
const moveTo = (p: Page, at: LatLng) => p.context().setGeolocation({ latitude: at.lat, longitude: at.lng, accuracy: 8 });
const shot = async (p: Page, name: string) => { if (!SHOTS) return; await p.waitForTimeout(500); await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const accessible = async (p: Page) => expect((await new AxeBuilder({ page: p }).analyze()).violations.map((v) => v.id)).toEqual([]);
async function handOut(admin: Page) {
  const code = (await admin.getByTestId('personal-code').innerText()).replace(/\s/g, '');
  expect(code).toMatch(/^\d{8}$/);
  await admin.getByRole('button', { name: 'Nimeshampa' }).click();
  return code;
}
async function enter(p: Page, number: string, code: string) {
  await p.getByLabel('Namba ya simu').fill(number);
  await p.getByLabel('Namba ya siri').fill(code);
  await p.getByRole('button', { name: 'Ingia' }).click();
  await expect(p.locator('header.top')).toBeVisible();
}

test('the owner adds two people, and they make a free trip over the real map with the phone GPS', async ({ browser }) => {
  const errors: string[] = [];
  const places = Object.fromEntries((await w.sql('SELECT p.name, ST_Y(p.point::geometry) AS lat, ST_X(p.point::geometry) AS lng FROM places p')).rows.map((p) => [p.name, { lat: p.lat, lng: p.lng }]));

  const admin = await phone(browser, 'admin');
  await expect(admin.locator('.demo-list')).toHaveCount(0);
  await accessible(admin);
  await admin.getByLabel('Namba ya siri').fill(OWNER_CODE);
  await admin.getByRole('button', { name: 'Ingia' }).click();
  await expect(admin.getByRole('heading', { name: 'Watu wa jaribio' })).toBeVisible();
  await expect(admin.getByText('Bado hujaongeza mtu')).toBeVisible();

  await admin.getByRole('button', { name: 'Ongeza abiria' }).click();
  await admin.getByLabel('Jina').fill('Asha Majaribio');
  await admin.getByLabel('Namba ya simu').fill('0712345681');
  await admin.getByRole('button', { name: 'Hifadhi na upate namba ya siri' }).click();
  await expect(admin.getByTestId('personal-code')).toBeVisible();
  await shot(admin, 'namba-ya-siri');
  const riderCode = await handOut(admin);

  await admin.getByRole('button', { name: 'Ongeza dereva' }).click();
  await admin.getByLabel('Jina').fill('Juma Majaribio');
  await admin.getByLabel('Namba ya simu').fill('0712345682');
  await admin.getByLabel('Namba ya chombo').fill('MC 123 ABC');
  await admin.getByLabel('Rangi ya chombo').fill('Nyekundu');
  await admin.getByLabel('Namba ya leseni ya udereva').fill('4001234567');
  await admin.getByLabel('Leseni inaisha lini?').fill('2030-01-01');
  await admin.getByLabel('Bima ya chombo inaisha lini?').fill('2030-01-01');
  const save = admin.getByRole('button', { name: 'Hifadhi na upate namba ya siri' });
  await expect(save).toBeDisabled();
  await admin.getByRole('checkbox').check();
  await shot(admin, 'ongeza-dereva');
  await accessible(admin);
  await save.click();
  const driverCode = await handOut(admin);
  await shot(admin, 'watu');

  const start = places['Soko Kuu']!;
  const [rider, driver] = await Promise.all([phone(browser, 'abiria'), phone(browser, 'dereva', places['Kituo cha Mandela'])]);
  for (const p of [admin, rider, driver]) p.on('pageerror', (e) => errors.push(e.message));
  await shot(rider, 'ingia');
  await Promise.all([enter(rider, '0712345681', riderCode), enter(driver, '0712345682', driverCode)]);
  await expect(rider.locator('.map-foot')).toContainText('OpenStreetMap');
  // The street layer has really been drawn, not only created.
  await expect.poll(() => rider.locator('canvas.map-roads').evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n / (d.length / 4); })).toBeGreaterThan(0.02);
  await shot(rider, 'ramani');
  await driver.getByRole('switch').click();
  await expect(driver.getByRole('switch')).toHaveAttribute('aria-checked', 'true');

  await rider.getByRole('button', { name: 'Ninatoka' }).click();
  await rider.getByRole('dialog').getByRole('button', { name: 'Soko Kuu' }).first().click();
  await rider.getByRole('button', { name: 'Ninaenda' }).click();
  await rider.getByRole('dialog').getByRole('searchbox').fill('Chanji');
  await rider.getByRole('dialog').getByRole('button', { name: 'Kituo cha Chanji' }).first().click();
  await rider.getByRole('radio', { name: /Bodaboda/ }).click();
  await shot(rider, 'njia');
  await rider.getByRole('button', { name: 'Endelea' }).click();
  await expect(rider.getByText('Hili ni jaribio, kwa hiyo usilipe.')).toBeVisible();
  await expect(rider.getByRole('button', { name: 'Taslimu' })).toHaveCount(0);
  await shot(rider, 'thibitisha');
  await rider.getByRole('button', { name: /^Omba / }).click();

  await expect(driver.getByRole('article', { name: 'Ombi jipya' })).toContainText('Bure, usimtoze abiria');
  await shot(driver, 'ombi');
  await driver.getByRole('button', { name: 'Kubali safari' }).click();
  await expect(rider.getByRole('heading', { name: 'Dereva anakuja' })).toBeVisible();
  await moveTo(driver, start);
  await driver.getByRole('button', { name: 'Nimefika' }).click();
  await driver.getByLabel('PIN ya abiria').fill(await rider.getByTestId('trip-pin').innerText());
  await driver.getByRole('button', { name: 'Anza safari' }).click();
  await expect(driver.getByRole('heading', { name: 'Safari inaendelea' })).toBeVisible();

  // The phone moves; the rider sees the vehicle move because the driver's own GPS said so.
  const path: LatLng[] = (await w.sql('SELECT path FROM quotes ORDER BY created_at DESC LIMIT 1')).rows[0].path;
  const car = rider.locator('.map-driver');
  const before = await car.getAttribute('transform');
  await moveTo(driver, path[Math.floor(path.length / 2)]!);
  await expect.poll(() => car.getAttribute('transform')).not.toBe(before);
  await shot(rider, 'njiani');
  await moveTo(driver, path.at(-1)!);
  await driver.getByRole('button', { name: 'Tumefika, maliza safari' }).click();
  await expect(driver.getByText('Safari ya jaribio ni bure.')).toBeVisible();
  await expect(rider.getByText('Usimlipe dereva.')).toBeVisible();
  await expect(driver.getByRole('button', { name: /Nimepokea/ })).toHaveCount(0);
  await shot(rider, 'mwisho'); await shot(driver, 'mwisho-dereva');
  await accessible(rider);

  await driver.getByRole('button', { name: 'Rudi kazini' }).click();
  await expect(driver.getByText('Kamisheni')).toHaveCount(0);
  await driver.getByRole('link', { name: 'Ripoti' }).click();
  await shot(driver, 'mapato');

  await admin.reload();
  await expect(admin.getByText('safari 1').first()).toBeVisible();
  await admin.getByRole('article').filter({ hasText: 'Juma Majaribio' }).getByRole('button', { name: 'Ondoa' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Muondoe' }).click();
  await expect(driver.getByLabel('Namba ya siri')).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});
