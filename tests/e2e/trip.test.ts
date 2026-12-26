import { accept, arrive, expect, finish, online, request, start, test } from './people';

test('a cash trip in three separate sessions, with receipt, rating, commission and audit timeline', async ({ open }) => {
  const [rider, driver] = await Promise.all([open('abiria', 'Neema'), open('dereva', 'Amani')]);
  await online(driver);
  await request(rider);
  await expect(rider.getByRole('heading', { name: 'Tunatafuta dereva' })).toBeVisible();

  await expect(driver.getByRole('article', { name: 'Ombi jipya' })).toContainText('Sehemu yako');
  await accept(driver);
  await expect(rider.getByRole('heading', { name: 'Dereva anakuja' })).toBeVisible();
  await expect(rider.locator('.driver')).toContainText('DEMO 001');
  await arrive(driver);
  await expect(rider.getByRole('heading', { name: 'Dereva amefika' })).toBeVisible();

  // The driver's app never holds the PIN, and a wrong one is refused.
  const pin = await rider.getByTestId('trip-pin').innerText();
  expect(pin).toMatch(/^\d{4}$/);
  await expect(driver.locator('body')).not.toContainText(pin);
  await driver.getByLabel('PIN ya abiria').fill(pin === '1234' ? '4321' : '1234');
  await driver.getByRole('button', { name: 'Anza safari' }).click();
  await expect(driver.locator('.toast')).toContainText('PIN');
  await start(driver, rider);
  await expect(rider.getByRole('heading', { name: 'Safari inaendelea' })).toBeVisible();
  await expect(rider.getByTestId('trip-pin')).toHaveCount(0);

  await finish(driver);
  const due = await driver.getByTestId('cash-due').innerText();
  await expect(rider.getByText('Malipo yanasubiri').first()).toBeVisible();
  await driver.getByRole('button', { name: 'Nimepokea TSh' }).click();
  await expect(rider.getByText('Imelipwa').first()).toBeVisible();
  await expect(rider.getByTestId('receipt-total')).toHaveText(due);
  await rider.getByRole('button', { name: 'Nyota 5' }).click();
  await rider.getByRole('button', { name: 'Tuma nyota 5' }).click();
  await expect(rider.getByText('Asante, umetoa nyota 5.')).toBeVisible();

  await driver.getByRole('button', { name: 'Rudi kazini' }).click();
  await expect(driver.locator('.tiles')).toContainText('Kamisheni unayodaiwa');
  await expect(driver.locator('.tiles')).not.toContainText('Kamisheni unayodaiwaTSh 0');

  const code = (await rider.locator('.panel small').first().innerText()).trim();
  const admin = await open('admin', 'Mmiliki', { viewport: { width: 1440, height: 900 } });
  await admin.getByRole('link', { name: 'Safari', exact: true }).click();
  await admin.getByRole('link', { name: code }).click();
  const timeline = admin.getByTestId('timeline');
  for (const step of ['Abiria ameomba safari', 'Ombi limetumwa kwa madereva', 'Dereva amekubali', 'Dereva amefika', 'PIN imekosewa', 'PIN imehakikiwa, safari imeanza', 'Safari imekamilika', 'Malipo yamethibitishwa', 'Tathmini imetolewa']) await expect(timeline).toContainText(step);
  await expect(admin.getByRole('heading', { name: 'Fedha' }).locator('..')).toContainText('Kamisheni 12%');
  await expect(admin.locator('body')).not.toContainText(`PIN ${pin}`);
});

test('two drivers race for one request and only one of them gets it', async ({ open, world }) => {
  const [rider, amani, zawadi] = await Promise.all([open('abiria', 'Neema'), open('dereva', 'Amani'), open('dereva', 'Zawadi')]);
  await Promise.all([online(amani), online(zawadi)]);
  await request(rider);
  const buttons = [amani, zawadi].map((p) => p.getByRole('button', { name: 'Kubali safari' }));
  await Promise.all(buttons.map((b) => expect(b).toBeVisible()));
  await Promise.all(buttons.map((b) => b.click({ noWaitAfter: true })));

  await expect.poll(async () => (await Promise.all([amani, zawadi].map((p) => p.getByRole('heading', { name: 'Mfuate abiria' }).count()))).sort().join()).toBe('0,1');
  const amaniWon = await amani.getByRole('heading', { name: 'Mfuate abiria' }).count() === 1;
  const loser = amaniWon ? zawadi : amani;
  await expect(loser.getByRole('heading', { name: 'Unasubiri ombi' })).toBeVisible();
  await expect(rider.locator('.driver')).toContainText(amaniWon ? 'DEMO 001' : 'DEMO 002');
  const { rows } = await world.sql(`SELECT count(*)::int AS rides, count(driver_id)::int AS drivers FROM rides`);
  expect(rows[0]).toEqual({ rides: 1, drivers: 1 });
});

test('the rider cancels while searching and after a driver accepted', async ({ open }) => {
  const [rider, driver] = await Promise.all([open('abiria', 'Neema'), open('dereva', 'Amani')]);
  await request(rider, { to: 'Mazwi' });
  await rider.getByRole('button', { name: 'Ghairi safari' }).click();
  await rider.getByRole('dialog').getByRole('button', { name: 'Ghairi safari' }).click();
  await expect(rider.getByRole('heading', { name: 'Safari imeghairiwa' })).toBeVisible();
  await expect(rider.getByText('Hujatozwa.')).toBeVisible();
  await rider.getByRole('button', { name: 'Omba safari nyingine' }).click();

  await online(driver);
  await request(rider, { to: 'Mazwi' });
  await accept(driver);
  await expect(rider.getByRole('heading', { name: 'Dereva anakuja' })).toBeVisible();
  await rider.getByRole('button', { name: 'Ghairi safari' }).click();
  await rider.getByRole('dialog').getByRole('button', { name: 'Ghairi safari' }).click();
  await expect(driver.locator('.toast')).toContainText('Abiria ameghairi safari');
  await expect(driver.getByRole('heading', { name: 'Unasubiri ombi' })).toBeVisible();
});

test('mobile money: a short payment goes to the accountant, who confirms it', async ({ open }) => {
  const [rider, driver] = await Promise.all([open('abiria', 'Baraka'), open('dereva', 'Juma')]);
  await online(driver);
  await request(rider, { cls: 'Bajaji', seats: 3, mobile: true });
  await accept(driver);
  await arrive(driver);
  await start(driver, rider);
  await finish(driver);
  await rider.getByRole('button', { name: 'Lipa pungufu' }).click();
  await expect(rider.getByText('Mhasibu anakagua')).toBeVisible();

  const books = await open('admin', 'Mhasibu', { viewport: { width: 1024, height: 800 } });
  await expect(books.getByText('Kiasi cha simu hakilingani')).toBeVisible();
  await books.getByRole('button', { name: 'Thibitisha imelipwa' }).click();
  await expect(books.getByRole('dialog').getByRole('button', { name: 'Thibitisha imelipwa' })).toBeDisabled();
  await books.getByLabel('Sababu, itabaki kwenye kumbukumbu').fill('Taarifa ya mtoa huduma inaonyesha kiasi kamili');
  await books.getByRole('dialog').getByRole('button', { name: 'Thibitisha imelipwa' }).click();
  await expect(rider.getByText('Imelipwa').first()).toBeVisible();
  await expect(books.getByText('Hakuna kinachosubiri uamuzi')).toBeVisible();
  await expect(books.getByText('Inalingana', { exact: true })).toBeVisible();
});
