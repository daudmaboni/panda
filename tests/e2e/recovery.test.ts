import { accept, arrive, expect, finish, online, request, start, test } from './people';

test('a driver finishes without a network, and everything is sent once when it returns', async ({ open, world }) => {
  const [rider, driver] = await Promise.all([open('abiria', 'Neema'), open('dereva', 'Amani')]);
  await online(driver);
  await request(rider, { to: 'Hospitali ya mfano' });
  await accept(driver);
  await arrive(driver);
  await start(driver, rider);

  await driver.context().setOffline(true);
  await finish(driver);
  await expect(driver.getByText('“Maliza safari” bado haijafika kwenye seva.')).toBeVisible();
  await expect(driver.getByText('Huna mtandao.')).toBeVisible();
  await expect(driver.getByTestId('gps-waiting')).toBeVisible();
  // The rider still sees a trip under way: the driver's phone cannot decide that it ended.
  await expect(rider.getByRole('heading', { name: 'Safari inaendelea' })).toBeVisible();

  await driver.context().setOffline(false);
  await expect(driver.getByTestId('cash-due')).toBeVisible();
  await expect(rider.getByText('Malipo yanasubiri').first()).toBeVisible();
  const { rows } = await world.sql(`SELECT count(*)::int AS n, (SELECT fare_basis FROM rides) AS basis FROM ride_events WHERE type = 'ride.completed'`);
  expect(rows[0].n).toBe(1);
  // The buffered positions arrived first, so the trip could be measured.
  expect(rows[0].basis).not.toBeNull();
});

test('a lost answer never creates a second ride, and the ride survives a closed app', async ({ open, world }) => {
  const rider = await open('abiria', 'Neema');
  let lost = 0;
  await rider.route('**/v1/rides', async (route) => {
    if (route.request().method() !== 'POST' || lost > 0) return route.continue();
    lost++;
    await route.fetch(); // the server received it, but the phone never hears back
    await route.abort('connectionreset');
  });
  await request(rider);
  await expect(rider.getByRole('heading', { name: 'Tunatafuta dereva' })).toBeVisible();
  expect(lost).toBe(1);
  expect((await world.sql('SELECT count(*)::int AS n FROM rides')).rows[0].n).toBe(1);

  const { context, url } = { context: rider.context(), url: rider.url() };
  await rider.close();
  const again = await context.newPage();
  await again.goto(url);
  await expect(again.getByRole('heading', { name: 'Tunatafuta dereva' })).toBeVisible();
});

test('without a network the last position is marked old, and a reload does not pretend that there is no trip', async ({ open }) => {
  const [rider, driver] = await Promise.all([open('abiria', 'Neema'), open('dereva', 'Amani')]);
  await online(driver);
  await request(rider);
  await accept(driver);
  await expect(rider.getByTestId('trip-pin')).toBeVisible();
  await rider.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await rider.context().setOffline(true);
  await expect(rider.getByText('Huna mtandao.')).toBeVisible();
  await expect(rider.getByRole('heading', { name: 'Dereva anakuja' })).toBeVisible();
  await expect(rider.getByTestId('stale-position')).toBeVisible();
  // Trips are never stored on the rider's phone, so after a reload the app says what it knows and offers help.
  await rider.reload();
  await expect(rider.getByRole('heading', { name: 'Una safari ambayo hatuwezi kuiona sasa' })).toBeVisible();
  await rider.context().setOffline(false);
  await expect(rider.getByRole('heading', { name: 'Dereva anakuja' })).toBeVisible();
  await expect(rider.locator('.driver')).toContainText('DEMO 001');
});

test('an emergency says what really happened to it: not sent, arrived, received', async ({ open }) => {
  const [rider, driver, desk] = await Promise.all([open('abiria', 'Neema'), open('dereva', 'Amani'), open('admin', 'Mhudumu', { viewport: { width: 1280, height: 800 } })]);
  await online(driver);
  await request(rider);
  await accept(driver);
  await rider.getByRole('button', { name: 'Dharura' }).click();
  await rider.context().setOffline(true);
  await rider.getByRole('button', { name: 'Tuma taarifa ya dharura' }).click();
  await expect(rider.getByText('Taarifa haijafika.')).toBeVisible();
  await rider.context().setOffline(false);
  await expect(rider.getByText('Bado hakuna mhudumu aliyeipokea.')).toBeVisible();
  await desk.getByRole('link', { name: /Matukio/ }).click();
  await desk.getByRole('button', { name: 'Pokea tukio' }).click();
  await expect(rider.getByText('Mhudumu amepokea saa')).toBeVisible();
});
