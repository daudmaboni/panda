import { mkdirSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { accept, arrive, expect, online, pick, request, test } from './people';

const WIDTHS = [360, 390, 768, 1440];
const SHOTS = 'test-results/screens';
mkdirSync(SHOTS, { recursive: true });

/** Nothing may stick out sideways, and every control needs a name and a size a thumb can hit. */
async function check(page: Page, name: string) {
  const problems: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 700 ? 780 : 900 });
    await page.waitForTimeout(120);
    problems.push(...await page.evaluate((w) => {
      const out: string[] = [];
      const doc = document.documentElement;
      if (doc.scrollWidth > doc.clientWidth + 1) out.push(`${w}: page is ${doc.scrollWidth - doc.clientWidth}px too wide`);
      const inside = document.querySelector('dialog[open]') ?? document;
      for (const el of inside.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const text = (el.getAttribute('aria-label') ?? el.innerText ?? '').trim() || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent) || el.closest('label')?.textContent;
        if (!text) out.push(`${w}: ${el.outerHTML.slice(0, 80)} has no name`);
        if (w < 700 && r.height < 32 && !(el as HTMLInputElement).type?.includes('checkbox')) out.push(`${w}: "${text}" is only ${Math.round(r.height)}px high`);
      }
      return out;
    }, width));
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
  }
  // Colour contrast, labels, roles and headings, at the phone width.
  await page.setViewportSize({ width: 390, height: 780 });
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  problems.push(...axe.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.html.slice(0, 90)} ${n.any[0]?.message ?? ''}`).join(' | ')}`));
  expect.soft(problems, name).toEqual([]);
}

test('rider and driver screens at four widths', async ({ open }) => {
  const [rider, driver] = await Promise.all([open('abiria', 'Neema'), open('dereva', 'Amani')]);
  await check(rider, 'abiria-1-mwanzo');
  await pick(rider, 'Ninatoka', 'Soko la Matola');
  await rider.getByRole('button', { name: 'Ninaenda' }).click();
  await check(rider, 'abiria-2-mahali');
  await rider.getByRole('dialog').getByRole('button', { name: 'Mazwi' }).click();
  await rider.getByRole('button', { name: /^Endelea ·/ }).click();
  await check(rider, 'abiria-3-thibitisha');
  await rider.getByRole('button', { name: 'Funga' }).click();
  await check(driver, 'dereva-1-mwanzo');
  await online(driver);
  await request(rider, { to: 'Mazwi' });
  await expect(driver.getByRole('button', { name: 'Kubali safari' })).toBeVisible();
  await driver.screenshot({ path: `${SHOTS}/dereva-2-ombi-390.png` });
  await accept(driver);
  await expect(rider.getByTestId('trip-pin')).toBeVisible();
  await check(rider, 'abiria-4-dereva-anakuja');
  await check(driver, 'dereva-3-mfuate');
  await rider.getByRole('button', { name: 'Dharura' }).click();
  await check(rider, 'abiria-5-dharura');
  await rider.keyboard.press('Escape');
  await arrive(driver);
  await check(driver, 'dereva-4-pin');
  await driver.getByRole('link', { name: 'Ripoti' }).click();
  await check(driver, 'dereva-5-ripoti');
  await driver.getByRole('link', { name: 'Akaunti' }).click();
  await check(driver, 'dereva-6-akaunti');
});

test('every admin section opens for the right role, at four widths', async ({ open, world }) => {
  const seen = { Mmiliki: ['Muhtasari', 'Safari', 'Madereva', 'Zamu', 'Fedha', 'Bei na mipaka', 'Taarifa za LATRA', 'Kikokotoo', 'Kumbukumbu'], Mhudumu: ['Matukio', 'Safari'], Mhasibu: ['Fedha'], Mhakiki: ['Madereva', 'Zamu', 'Bei na mipaka'] };
  const [rider, driver] = [await world.login('Baraka'), await world.login('Juma')];
  const at = await world.places(rider);
  await world.online(driver, at['Soko la Matola']!);
  const ride = await world.ride(rider, driver, at['Soko la Matola']!, at.Mazwi!, 'COMPLETED', { cls: 'BAJAJI', seats: 2 });
  await driver.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: ride.finalFareTzs });
  await rider.post('/cases', { rideId: ride.id, category: 'LOST_ITEM', description: 'Nimeacha mwavuli mweusi' });
  await Promise.all(Object.entries(seen).map(async ([name, sections]) => {
    const page = await open('admin', name);
    await expect(page.locator('.side a')).toHaveCount(sections.length);
    for (const s of sections) {
      await page.locator('.side').getByRole('link', { name: new RegExp(`^${s}`) }).click();
      await expect(page.locator('.desk-main h1').first()).toBeVisible();
      await expect(page.locator('.skeleton')).toHaveCount(0);
      if (name === 'Mmiliki' || !seen.Mmiliki.includes(s)) await check(page, `admin-${s.toLowerCase().replaceAll(' ', '-')}`);
    }
    if (name === 'Mmiliki') {
      await page.locator('.side').getByRole('link', { name: 'Safari', exact: true }).click();
      await page.getByRole('link', { name: ride.code }).click();
      await expect(page.getByTestId('timeline')).toContainText('Safari imekamilika');
      await check(page, 'admin-safari-moja');
    }
    if (name === 'Mhakiki') {
      await page.locator('.side').getByRole('link', { name: /^Madereva/ }).click();
      await page.getByRole('button', { name: /Elia Mfano/ }).click();
      await check(page, 'admin-uhakiki');
    }
  }));
});

test('a trip can be ordered with the keyboard alone and with text at double size', async ({ open }) => {
  const rider = await open('abiria', 'Neema');
  const press = async (name: RegExp | string, role: 'button' | 'radio' = 'button') => { await rider.getByRole(role, { name }).first().focus(); await rider.keyboard.press('Enter'); };
  await press('Ninatoka');
  await press('Soko la Matola');
  await press('Ninaenda');
  await press('Mazwi');
  await rider.addStyleTag({ content: 'html{font-size:200%!important}' });
  await rider.waitForTimeout(200);
  // Lists what sticks out, so that a failure says where to look.
  expect(await rider.evaluate(() => { const w = document.documentElement.clientWidth; return document.documentElement.scrollWidth <= w + 1 ? [] : [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > w + 1 && !e.closest('.map')).map((e) => `${e.tagName}.${e.getAttribute('class')} ${Math.round(e.getBoundingClientRect().right - w)}px`); })).toEqual([]);
  await rider.screenshot({ path: `${SHOTS}/abiria-maandishi-makubwa.png`, fullPage: true });
  await press(/^Endelea ·/);
  await expect(rider.getByRole('dialog')).toBeVisible();
  await rider.keyboard.press('Escape');
  await expect(rider.getByRole('dialog')).toHaveCount(0);
  await press(/^Endelea ·/);
  await press(/^Omba /);
  await expect(rider.getByRole('heading', { name: 'Tunatafuta dereva' })).toBeVisible();
});
