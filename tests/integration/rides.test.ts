import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { DriverState, Place, Ride } from '@ride/contracts';
import { code, createWorld, type Client, type World } from './harness';

type User = Client & { userId: string };
let w: World;
let neema: User, baraka: User, amani: User, zawadi: User, juma: User, ops: User;
let P: Record<string, Place>;

beforeAll(async () => {
  w = await createWorld();
  [neema, baraka, amani, zawadi, juma, ops] = await Promise.all(['Neema', 'Baraka', 'Amani', 'Zawadi', 'Juma', 'Uendeshaji'].map((n) => w.login(n))) as [User, User, User, User, User, User];
  P = await w.places(neema);
});
afterAll(() => w.close());

/** Leaves nobody online and no ride open, so tests do not depend on one another. */
afterEach(async () => {
  for (const d of [amani, zawadi, juma]) await w.offline(d);
  const { rows } = await w.sql(`SELECT id, state FROM rides WHERE state IN ('SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS')`);
  for (const r of rows) await ops.post(`/admin/rides/${r.id}/override`, { action: r.state === 'IN_PROGRESS' ? 'COMPLETE' : 'CANCEL', reason: 'Kusafisha baada ya jaribio' });
});

describe('T01 classes and places', () => {
  it('refuses two riders on a boda and four in a bajaji', async () => {
    expect(code(await w.quote(neema, P['Soko la Matola']!, P.Mazwi!, 'BODA', 2))).toBe('SEATS_EXCEEDED');
    expect(code(await w.quote(neema, P['Soko la Matola']!, P.Mazwi!, 'BAJAJI', 4))).toBe('SEATS_EXCEEDED');
    expect((await w.quote(neema, P['Soko la Matola']!, P.Mazwi!, 'BAJAJI', 3)).status).toBe(200);
  });
  it('refuses the same place, a place outside the zone and a place without a road', async () => {
    const m = P['Soko la Matola']!;
    expect(code(await w.quote(neema, m, m))).toBe('SAME_PLACE');
    expect(code(await w.quote(neema, m, { lat: m.lat + 0.0001, lng: m.lng }))).toBe('SAME_PLACE');
    expect(code(await w.quote(neema, m, { lat: -8.9, lng: 33.4 }))).toBe('OUTSIDE_ZONE');
    expect(code(await w.quote(neema, m, { lat: -7.966 - 3.3 / 110.574, lng: 31.617 - 3 / 110.2 }))).toBe('NO_ROAD');
  });
  it('charges three bajaji passengers the same as one', async () => {
    const one = await w.quote(neema, P['Soko la Matola']!, P.Chanji!, 'BAJAJI', 1);
    const three = await w.quote(neema, P['Soko la Matola']!, P.Chanji!, 'BAJAJI', 3);
    expect(three.body.totalTzs).toBe(one.body.totalTzs);
  });
  it('finds places by a local name', async () => {
    const { body } = await neema.get('/places?zone=sumbawanga&q=stendi%20kuu');
    expect(body.items.map((p: Place) => p.name)).toEqual(['Stendi ya Katumba']);
  });
});

describe('T02 quotes', () => {
  it('uses the approved rule on a 4 km, 12 minute route', async () => {
    const real = w.fakes.routing.route;
    const path = [P['Soko la Matola']!, P.Mazwi!].map(({ lat, lng }) => ({ lat, lng }));
    try {
      w.fakes.routing.route = async () => ({ metres: 4000, seconds: 720, path });
      expect((await w.quote(neema, P['Soko la Matola']!, P.Mazwi!)).body.totalTzs).toBe(3450);
      expect((await w.quote(neema, P['Soko la Matola']!, P.Mazwi!, 'BAJAJI', 3)).body.totalTzs).toBe(5000);
      for (const [metres, short] of [[999, true], [1000, true], [1001, false]] as const) {
        w.fakes.routing.route = async () => ({ metres, seconds: 180, path });
        const q = await w.quote(neema, P['Soko la Matola']!, P.Mazwi!);
        expect(q.body).toMatchObject({ totalTzs: 1500, breakdown: { shortTrip: short } });
      }
    } finally { w.fakes.routing.route = real; }
  });
  it('needs a new confirmation when a quote expires, belongs to someone else or was used', async () => {
    const q = (await w.quote(neema, P['Soko la Matola']!, P.Mazwi!)).body;
    expect(code(await baraka.post('/rides', { quoteId: q.quoteId, paymentMethod: 'CASH' }))).toBe('NOT_FOUND');
    await w.sql(`UPDATE quotes SET expires_at = now() - interval '1 second' WHERE id = $1`, [q.quoteId]);
    const r = await neema.post('/rides', { quoteId: q.quoteId, paymentMethod: 'CASH' });
    expect([r.status, code(r)]).toEqual([409, 'QUOTE_EXPIRED']);
    const ride = await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    const used = (await w.sql('SELECT quote_id FROM rides WHERE id = $1', [ride.id])).rows[0].quote_id;
    expect(code(await neema.post('/rides', { quoteId: used, paymentMethod: 'CASH' }))).toBe('QUOTE_USED');
  });
  it('ignores a fare sent by the phone', async () => {
    const q = (await w.quote(neema, P['Soko la Matola']!, P.Chanji!)).body;
    const r = await neema.post<Ride>('/rides', { quoteId: q.quoteId, paymentMethod: 'CASH', amountTzs: 1, finalFareTzs: 1, riderId: baraka.userId });
    expect(r.body.estimatedFareTzs).toBe(q.totalTzs);
  });
});

describe('T03 pressing twice', () => {
  it('creates one ride for ten simultaneous presses with one key', async () => {
    const q = (await w.quote(neema, P['Soko la Matola']!, P.Mazwi!)).body;
    const key = randomUUID();
    const all = await Promise.all(Array.from({ length: 10 }, () => neema.post<Ride>('/rides', { quoteId: q.quoteId, paymentMethod: 'CASH' }, key)));
    expect(all.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
    expect(all.filter((r) => r.headers.get('idempotency-replayed')).length).toBe(9);
    expect((await w.sql('SELECT count(*) AS n FROM rides WHERE quote_id = $1', [q.quoteId])).rows[0].n).toBe(1);
    for (const r of all) expect(r.body).toEqual(all[0]!.body);
  });
  it('replays an answer with its PIN without storing the PIN', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const ride = await w.ride(neema, amani, P['Soko la Matola']!, P.Mazwi!, 'ACCEPTED');
    const key = randomUUID();
    const send = () => neema.post<Ride>(`/rides/${ride.id}/messages`, { body: 'Niko geti la pili' }, key);
    const [first, second] = [await send(), await send()];
    expect(first.body.pin).toMatch(/^\d{4}$/);
    expect(second.body).toEqual(first.body);
    expect(second.body.messages).toHaveLength(1);
    expect((await w.sql(`SELECT response->>'pin' AS pin FROM idempotency_keys WHERE key = $1`, [key])).rows[0].pin).toBe('@derived');
  });
  it('refuses the same key with another request, and a request without a key', async () => {
    const [a, b] = [await w.quote(neema, P['Soko la Matola']!, P.Mazwi!), await w.quote(neema, P['Soko la Matola']!, P.Chanji!)];
    const key = randomUUID();
    await neema.post('/rides', { quoteId: a.body.quoteId, paymentMethod: 'CASH' }, key);
    const r = await neema.post('/rides', { quoteId: b.body.quoteId, paymentMethod: 'CASH' }, key);
    expect([r.status, code(r)]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    expect(code(await neema.call('POST', '/rides', { quoteId: b.body.quoteId, paymentMethod: 'CASH' }))).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
  it('finds the same ride after a lost connection, and allows one at a time', async () => {
    const ride = await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    expect((await neema.get('/rides/active')).body.ride.id).toBe(ride.id);
    const q = (await w.quote(neema, P['Soko la Matola']!, P.Chanji!)).body;
    const again = await neema.post('/rides', { quoteId: q.quoteId, paymentMethod: 'CASH' });
    expect(again.body.error).toMatchObject({ code: 'RIDE_ACTIVE', details: { rideId: ride.id } });
  });
});

describe('T04 drivers racing', () => {
  it('lets exactly one of two drivers win, every time', async () => {
    await w.online(amani, P['Soko la Matola']!);
    await w.online(zawadi, P['Stendi ya Zamani']!);
    for (let i = 0; i < 8; i++) {
      const ride = await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
      const [a, b] = [(await w.offers(amani))[0]!, (await w.offers(zawadi))[0]!];
      expect([a.rideId, b.rideId]).toEqual([ride.id, ride.id]);
      const results = await Promise.all([amani.post<Ride>(`/offers/${a.id}/accept`), zawadi.post<Ride>(`/offers/${b.id}/accept`)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(code(results.find((r) => r.status === 409)!)).toBe('OFFER_TAKEN');
      const { rows } = await w.sql(`SELECT count(*) AS n FROM offers WHERE ride_id = $1 AND status = 'ACCEPTED'`, [ride.id]);
      expect(rows[0].n).toBe(1);
      await neema.post(`/rides/${ride.id}/cancel`, { reason: 'CHANGED_MIND' });
    }
  });
  it('gives one driver only one of two rides accepted at once', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const r1 = await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    const r2 = await w.request(baraka, P['Soko la Matola']!, P.Chanji!);
    const o1 = (await w.offers(amani))[0]!;
    // Dispatch never makes a second open offer, so the clash is set up directly in the database.
    const o2 = (await w.sql(`INSERT INTO offers (ride_id, driver_id, vehicle_id, round, pickup_metres, pickup_seconds, expires_at)
      SELECT $1, driver_id, vehicle_id, 1, 10, 10, expires_at FROM offers WHERE id = $2 RETURNING id`, [r2.id, o1.id])).rows[0];
    const results = await Promise.all([amani.post(`/offers/${o1.id}/accept`), amani.post(`/offers/${o2.id}/accept`)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(code(results.find((r) => r.status === 409)!)).toBe('DRIVER_BUSY');
    expect((await w.sql(`SELECT count(*) AS n FROM rides WHERE driver_id = $1 AND state = 'ACCEPTED'`, [amani.userId])).rows[0].n).toBe(1);
    expect(r1.id).not.toBe(r2.id);
  });
  it('the database itself refuses a second active ride for a driver', async () => {
    await w.online(amani, P['Soko la Matola']!);
    await w.ride(neema, amani, P['Soko la Matola']!, P.Mazwi!, 'ACCEPTED');
    const other = await w.request(baraka, P['Soko la Matola']!, P.Chanji!);
    await expect(w.sql(`UPDATE rides SET state = 'ACCEPTED', driver_id = r.driver_id, vehicle_id = r.vehicle_id FROM (SELECT driver_id, vehicle_id FROM rides WHERE driver_id = $2 AND state = 'ACCEPTED') r WHERE id = $1`, [other.id, amani.userId]))
      .rejects.toMatchObject({ constraint: 'one_active_ride_per_driver' });
  });
  it('lets one press of accept be repeated safely', async () => {
    await w.online(amani, P['Soko la Matola']!);
    await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    const [o] = await w.offers(amani);
    const key = randomUUID();
    const [x, y] = await Promise.all([amani.post<Ride>(`/offers/${o!.id}/accept`, {}, key), amani.post<Ride>(`/offers/${o!.id}/accept`, {}, key)]);
    expect([x.status, y.status, x.body.version]).toEqual([200, 200, y.body.version]);
  });
});

describe('T05 PIN and permissions', () => {
  it('counts wrong PINs, locks, and opens again only through an operator', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const ride = await w.ride(neema, amani, P['Soko la Matola']!, P.Mazwi!, 'ARRIVED');
    const { pin } = (await neema.get<Ride>(`/rides/${ride.id}`)).body;
    const wrong = pin === '0000' ? '1111' : '0000';
    for (let i = 4; i >= 1; i--) {
      const r = await amani.post(`/rides/${ride.id}/start`, { pin: wrong });
      expect(r.body.error).toMatchObject({ code: 'PIN_INVALID', details: { attemptsLeft: i } });
    }
    expect(code(await amani.post(`/rides/${ride.id}/start`, { pin: wrong }))).toBe('PIN_LOCKED');
    expect(code(await amani.post(`/rides/${ride.id}/start`, { pin }))).toBe('PIN_LOCKED');
    expect((await ops.post(`/admin/rides/${ride.id}/override`, { action: 'UNLOCK_PIN', reason: 'Abiria amethibitishwa kwa simu' })).status).toBe(200);
    expect((await amani.post<Ride>(`/rides/${ride.id}/start`, { pin })).body.state).toBe('IN_PROGRESS');
  });
  it('never shows the PIN to the driver, the database or the admin', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const ride = await w.ride(neema, amani, P['Soko la Matola']!, P.Mazwi!, 'ARRIVED');
    const seen = (await neema.get<Ride>(`/rides/${ride.id}`)).body;
    expect(seen.pin).toMatch(/^\d{4}$/);
    expect((await amani.get<Ride>(`/rides/${ride.id}`)).body.pin).toBeNull();
    expect((await amani.get<DriverState>('/driver/state')).body.ride!.pin).toBeNull();
    expect((await ops.get(`/admin/rides/${ride.id}`)).body).not.toHaveProperty('pin');
    const stored = (await w.sql(`SELECT response->>'pin' AS pin FROM idempotency_keys WHERE response->>'id' = $1`, [ride.id])).rows.map((r) => r.pin);
    expect(stored.filter((p) => p !== null && p !== '@derived')).toEqual([]);
    const events = (await w.sql('SELECT data FROM ride_events WHERE ride_id = $1', [ride.id])).rows;
    expect(JSON.stringify(events)).not.toContain(`"${seen.pin}"`);
  });
  it('keeps strangers out of rides, receipts, offers and GPS', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const ride = await w.ride(neema, amani, P['Soko la Matola']!, P.Mazwi!, 'COMPLETED');
    const mine = (await neema.get<Ride>(`/rides/${ride.id}`)).body;
    for (const r of [await baraka.get(`/rides/${ride.id}`), await zawadi.get(`/rides/${ride.id}`), await baraka.get(`/receipts/${mine.receiptId}`), await zawadi.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: 1 })]) {
      expect([r.status, r.body.path, r.body.driver]).toEqual([404, undefined, undefined]);
    }
    await amani.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: ride.finalFareTzs });
    expect((await amani.get(`/receipts/${mine.receiptId}`)).status).toBe(403);
    expect((await neema.get(`/admin/rides/${ride.id}`)).status).toBe(403);
    expect((await neema.get('/driver/state')).status).toBe(403);
    expect((await neema.call('GET', '/me', undefined, { cookie: '' })).status).toBe(401);
  });
  it('refuses an expired offer, another driver’s offer and skipped steps', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const ride = await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    const [o] = await w.offers(amani);
    expect((await zawadi.post(`/offers/${o!.id}/accept`)).status).toBe(404);
    await w.sql(`UPDATE offers SET expires_at = now() - interval '1 second' WHERE id = $1`, [o!.id]);
    expect(code(await amani.post(`/offers/${o!.id}/accept`))).toBe('OFFER_EXPIRED');
    await neema.post(`/rides/${ride.id}/cancel`, { reason: 'OTHER' });
    const live = await w.ride(neema, amani, P['Soko la Matola']!, P.Mazwi!, 'ACCEPTED');
    const r = await amani.post(`/rides/${live.id}/start`, { pin: '1234' });
    expect(r.body.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { state: 'ACCEPTED' } });
    expect((await amani.post(`/rides/${live.id}/complete`)).status).toBe(409);
    expect(code(await amani.post(`/rides/${live.id}/arrive`, { expectedVersion: 1 }))).toBe('VERSION_CONFLICT');
  });
  it('checks that the driver is really at the pickup point', async () => {
    await w.online(amani, P['Stendi ya Zamani']!);
    const ride = await w.ride(neema, amani, P['Soko la Matola']!, P.Mazwi!, 'ACCEPTED');
    await w.position(amani, P['Stendi ya Zamani']!);
    expect(code(await amani.post(`/rides/${ride.id}/arrive`))).toBe('NOT_NEAR_PICKUP');
    await w.position(amani, P['Soko la Matola']!, { accuracyM: 900 });
    expect(code(await amani.post(`/rides/${ride.id}/arrive`))).toBe('GPS_UNRELIABLE');
    await ops.post(`/admin/rides/${ride.id}/override`, { action: 'ARRIVE', reason: 'Abiria amethibitisha dereva yupo' });
    const seen = (await ops.get(`/admin/rides/${ride.id}`)).body;
    expect(seen.state).toBe('ARRIVED');
    expect(seen.audit.map((a: any) => a.action)).toContain('ride.override.arrive');
  });
});

describe('T06 cancelling and finding nobody', () => {
  it('costs nothing, frees the driver and closes old offers', async () => {
    await w.online(amani, P['Soko la Matola']!);
    await w.online(zawadi, P['Soko la Matola']!);
    const ride = await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    const [stale] = await w.offers(zawadi);
    await amani.post(`/offers/${(await w.offers(amani))[0]!.id}/accept`);
    const r = await amani.post<Ride>(`/rides/${ride.id}/cancel`, { reason: 'VEHICLE_FAULT' });
    expect(r.body).toMatchObject({ state: 'CANCELLED', payment: null, finalFareTzs: null, pickupNote: null });
    const seen = (await neema.get<Ride>(`/rides/${ride.id}`)).body;
    expect(seen).toMatchObject({ state: 'CANCELLED', payment: null, pin: null });
    expect(seen.driver!.position).toBeNull();
    expect((await zawadi.post(`/offers/${stale!.id}/accept`)).status).toBe(409);
    expect((await neema.get<Ride>(`/rides/${ride.id}`)).body.state).toBe('CANCELLED');
    const state = (await amani.get<DriverState>('/driver/state')).body;
    expect([state.online, state.ride]).toEqual([true, null]);
    const next = await w.request(baraka, P['Soko la Matola']!, P.Chanji!);
    expect((await w.offers(amani))[0]!.rideId).toBe(next.id);
  });
  it('cannot be cancelled once the trip has started', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const ride = await w.ride(neema, amani, P['Soko la Matola']!, P.Mazwi!, 'IN_PROGRESS');
    expect(code(await neema.post(`/rides/${ride.id}/cancel`, { reason: 'CHANGED_MIND' }))).toBe('INVALID_TRANSITION');
  });
  it('ends as NO_DRIVER without a debt, and a new request needs the rider', async () => {
    const ride = await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    await w.sql(`UPDATE rides SET search_expires_at = now() WHERE id = $1`, [ride.id]);
    await w.tick();
    expect((await neema.get<Ride>(`/rides/${ride.id}`)).body).toMatchObject({ state: 'NO_DRIVER', payment: null });
    expect((await neema.get('/rides/active')).body.ride).toBeNull();
    expect((await w.sql('SELECT count(*) AS n FROM ledger_transactions WHERE ride_id = $1', [ride.id])).rows[0].n).toBe(0);
  });
  it('asks the next driver after a decline and never the same one twice', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const ride = await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    await amani.post(`/offers/${(await w.offers(amani))[0]!.id}/decline`);
    await w.tick();
    expect(await w.offers(amani)).toEqual([]);
    await w.online(zawadi, P.Mazwi!);
    await w.tick();
    expect((await w.offers(zawadi))[0]!.rideId).toBe(ride.id);
  });
  it('widens the search in rings and offers to the nearest two by road', async () => {
    await w.online(amani, P.Chanji!);
    const ride = await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    expect((await w.offers(amani))[0]!.pickupMetres).toBeGreaterThan(3000);
    const { rows } = await w.sql(`SELECT data FROM ride_events WHERE ride_id = $1 AND type = 'offers.sent'`, [ride.id]);
    expect(rows[0].data.radiusM).toBe(5000);
  });
  it('gives nothing to a driver who is offline, stale, inaccurate or in the wrong class', async () => {
    await w.online(juma, P['Soko la Matola']!);
    await w.online(amani, P['Soko la Matola']!);
    await w.sql(`UPDATE driver_positions SET recorded_at = now() - interval '46 seconds' WHERE driver_id = $1`, [amani.userId]);
    await w.online(zawadi, P['Soko la Matola']!);
    await w.offline(zawadi);
    await w.request(neema, P['Soko la Matola']!, P.Mazwi!);
    for (const d of [juma, amani, zawadi]) expect(await w.offers(d)).toEqual([]);
  });
});

describe('the whole trip', () => {
  it('shows fare, receipt, rating, commission and timeline to the right people', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const ride = await w.ride(neema, amani, P['Soko la Matola']!, P.Chanji!, 'COMPLETED');
    expect(ride).toMatchObject({ state: 'COMPLETED', fareStatus: 'FINAL', fareBasis: 'QUOTE', payment: { status: 'PENDING' } });
    const paid = await amani.post<Ride>(`/rides/${ride.id}/cash-confirm`, { receivedTzs: ride.finalFareTzs });
    expect(paid.body.payment!.status).toBe('PAID');
    const rated = await neema.post<Ride>(`/rides/${ride.id}/rating`, { stars: 5 });
    expect(rated.body.myRating).toBe(5);
    expect(code(await neema.post(`/rides/${ride.id}/rating`, { stars: 1 }))).toBe('ALREADY_RATED');
    const receipt = (await neema.get(`/receipts/${rated.body.receiptId}`)).body;
    expect(receipt).toMatchObject({ finalFareTzs: ride.estimatedFareTzs, payment: { status: 'PAID' }, sample: true });
    await w.tick();
    const seen = (await ops.get(`/admin/rides/${ride.id}`)).body;
    expect(seen.events.filter((e: any) => e.toState).map((e: any) => e.toState)).toEqual(['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED']);
    expect(seen.events.map((e: any) => e.seq)).toEqual(seen.events.map((_: any, i: number) => i + 1));
    expect(seen).toMatchObject({ commissionTzs: Math.round(ride.finalFareTzs! * 0.12), rating: { stars: 5 }, reportedToRegulator: true });
  });
  it('carries messages without phone numbers and shares a trip through an expiring link', async () => {
    await w.online(amani, P['Soko la Matola']!);
    const ride = await w.ride(neema, amani, P['Soko la Matola']!, P.Mazwi!, 'ACCEPTED');
    await neema.post(`/rides/${ride.id}/messages`, { body: 'Niko geti la pili' });
    const seen = (await amani.get<Ride>(`/rides/${ride.id}`)).body;
    expect(seen.messages).toMatchObject([{ mine: false, body: 'Niko geti la pili' }]);
    expect(JSON.stringify(seen)).not.toMatch(/\+255/);
    const { body: share } = await neema.post(`/rides/${ride.id}/share`);
    const open = await fetch(`${w.base}/v1/share/${share.token}`).then((r) => r.json()) as any;
    expect(open).toMatchObject({ state: 'ACCEPTED', plate: 'DEMO 001' });
    expect(JSON.stringify(open)).not.toContain('Neema');
    await w.sql(`UPDATE trip_shares SET expires_at = now()`);
    expect((await fetch(`${w.base}/v1/share/${share.token}`)).status).toBe(404);
  });
  it('pages through history without gaps or repeats', async () => {
    const seen: string[] = [];
    let cursor = '';
    do {
      const { body } = await neema.get(`/rides?limit=3${cursor && `&cursor=${cursor}`}`);
      seen.push(...body.items.map((r: any) => r.id));
      cursor = body.nextCursor;
    } while (cursor);
    const { rows } = await w.sql('SELECT count(*) AS n FROM rides WHERE rider_id = $1', [neema.userId]);
    expect(seen.length).toBe(rows[0].n);
    expect(new Set(seen).size).toBe(seen.length);
  });
});
