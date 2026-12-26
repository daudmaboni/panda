import { resolve } from 'node:path';
import { expect, test as base, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { createWorld, type World } from '../integration/harness';

type AppName = 'abiria' | 'dereva' | 'admin';
type Open = (app: AppName, name: string, options?: BrowserContextOptions) => Promise<Page>;

/** One server and database per test. `open` signs a person in inside a browser session of their own. */
export const test = base.extend<{ world: World; open: Open; quiet: string[] }>({
  // eslint-disable-next-line no-empty-pattern
  world: async ({}, use) => {
    const world = await createWorld({ WEB_DIST: resolve('dist/web') }, true);
    await use(world);
    await world.close();
  },
  // eslint-disable-next-line no-empty-pattern
  quiet: async ({}, use) => { const errors: string[] = []; await use(errors); expect(errors, 'uncaught errors in a page').toEqual([]); },
  open: async ({ browser, world, quiet }, use) => {
    const opened: Awaited<ReturnType<Browser['newContext']>>[] = [];
    await use(async (app, name, options = {}) => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'sw-TZ', timezoneId: 'Africa/Dar_es_Salaam', ...options });
      opened.push(context);
      const page = await context.newPage();
      page.on('pageerror', (e) => quiet.push(`${app} ${name}: ${e.message}`));
      await page.goto(`${world.base}/${app}/`);
      await page.locator('.demo-list').getByRole('button', { name: `${name} Mfano` }).click();
      await expect(page.locator('header.top')).toBeVisible();
      return page;
    });
    await Promise.all(opened.map((c) => c.close()));
  },
});
export { expect };

export async function pick(page: Page, which: 'Ninatoka' | 'Ninaenda', place: string) {
  await page.getByRole('button', { name: which }).click();
  await page.getByRole('dialog').getByRole('button', { name: place }).first().click();
}
export async function request(page: Page, o: { from?: string; to?: string; cls?: 'Bodaboda' | 'Bajaji'; seats?: number; mobile?: boolean } = {}) {
  await pick(page, 'Ninatoka', o.from ?? 'Soko la Matola');
  await pick(page, 'Ninaenda', o.to ?? 'Stendi ya Katumba');
  for (let i = 1; i < (o.seats ?? 1); i++) await page.getByRole('button', { name: 'Ongeza abiria' }).click();
  await page.getByRole('radio', { name: new RegExp(o.cls ?? 'Bodaboda') }).click();
  await page.getByRole('button', { name: /^Endelea ·/ }).click();
  if (o.mobile) await page.getByRole('button', { name: 'Pesa kwa simu' }).click();
  await page.getByRole('button', { name: /^Omba / }).click();
}
export async function online(page: Page) {
  await page.getByRole('switch').click();
  await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
}
export const accept = (page: Page) => page.getByRole('button', { name: 'Kubali safari' }).click();
export async function arrive(driver: Page) {
  await driver.getByRole('button', { name: 'Sogea hadi kwa abiria' }).click();
  await expect(driver.getByRole('button', { name: 'Sogea hadi kwa abiria' })).toBeEnabled({ timeout: 25_000 });
  await driver.getByRole('button', { name: 'Nimefika' }).click();
}
export async function start(driver: Page, rider: Page) {
  const pin = await rider.getByTestId('trip-pin').innerText();
  await driver.getByLabel('PIN ya abiria').fill(pin);
  await driver.getByRole('button', { name: 'Anza safari' }).click();
  await expect(driver.getByRole('heading', { name: 'Safari inaendelea' })).toBeVisible();
}
export async function finish(driver: Page) {
  await driver.getByRole('button', { name: 'Endesha hadi mwisho wa njia' }).click();
  await expect(driver.getByRole('button', { name: 'Endesha hadi mwisho wa njia' })).toBeEnabled({ timeout: 25_000 });
  await driver.getByRole('button', { name: 'Tumefika, maliza safari' }).click();
}
