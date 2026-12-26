import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DriverState, Place, Ride, ZoneMap } from '@ride/contracts';
import { haversineMetres } from '@ride/domain';
import { loadConfig } from '../../apps/api/src/core/config';
import { setUpPilot } from '../../scripts/pilot-setup';
import { Client, code, createPilotWorld, type World } from './harness';

const OWNER_CODE = 'mmiliki-wa-jaribio-2026';
let w: World;
let owner: Client, rider: Client, driver: Client;
let P: Record<string, Place>;
const invited: Record<string, { id: string; code: string }> = {};
const papers = { licenceNo: 'L-12345', licenceExpires: '2099-01-01', insuranceExpires: '2099-01-01', plate: 'mc 123  abc', vehicleClass: 'BODA', colour: 'Nyekundu', sighted: true };
const enter = async (app: 'rider' | 'driver' | 'admin', body: object) => {
  const c = new Client(w.base, app);
  return { c, r: await c.post('/auth/personal', { app, ...body }) };
};

beforeAll(async () => {
  w = await createPilotWorld(OWNER_CODE);
  owner = (await enter('admin', { code: OWNER_CODE })).c;
});
afterAll(async () => { await w.close(); });

describe('private trial', () => {
  it('has no demo tools, no SMS sign-in and no demo people', async () => {
    const c = new Client(w.base, 'rider');
    expect((await c.get('/demo/accounts')).status).toBe(404);
    expect((await c.get('/demo/codes?phone=%2B255700000000')).status).toBe(404);
    expect((await c.post('/auth/otp/request', { phone: '0712345678', app: 'rider' })).status).toBe(404);
    expect((await c.get('/meta')).body.mode).toBe('pilot');
  });

  it('lets only the owner add people, and shows each code once', async () => {
    const r = await owner.post('/admin/people', { name: 'Abiria Mmoja', phone: '0712 345 671' });
    expect(r.body.code).toMatch(/^\d{8}$/);
    invited.rider = r.body;
    const d = await owner.post('/admin/people', { name: 'Dereva Mmoja', phone: '0712 345 672', driver: papers });
    expect(d.status).toBe(200);
    invited.driver = d.body;
    expect(code(await owner.post('/admin/people', { name: 'Mwingine', phone: '0712 345 671' }))).toBe('DUPLICATE');
    const list = (await owner.get('/admin/people')).body.items;
    expect(list.map((p: any) => [p.kind, p.plate])).toEqual([['DRIVER', 'MC 123 ABC'], ['RIDER', null]]);
    expect(JSON.stringify([list, (await w.sql('SELECT * FROM audit_log')).rows])).not.toContain(invited.rider!.code);
    rider = (await enter('rider', { phone: '0712345671', code: invited.rider!.code })).c;
    expect((await rider.get('/me')).body.name).toBe('Abiria Mmoja');
    expect((await rider.get('/admin/people')).status).toBe(403);
  });

  it('refuses a driver whose papers have run out or were not seen', async () => {
    const late = await owner.post('/admin/people', { name: 'Bima Imeisha', phone: '0712345673', driver: { ...papers, plate: 'MC 999 XYZ', insuranceExpires: '2020-01-01' } });
    expect(late.body.error.details.fields).toHaveProperty(['driver.insuranceExpires']);
    expect((await owner.post('/admin/people', { name: 'Hakuonwa', phone: '0712345673', driver: { ...papers, plate: 'MC 999 XYZ', sighted: false } })).status).toBe(422);
  });

  it('gives strangers and wrong codes the same answer, and locks after five mistakes', async () => {
    const stranger = await enter('rider', { phone: '0755555555', code: '12345678' });
    const wrong = await enter('rider', { phone: '0712345671', code: '00000000' });
    expect([stranger.r.status, stranger.r.body.error.message]).toEqual([wrong.r.status, wrong.r.body.error.message]);
    // A rider's code does not open the driver app.
    expect((await enter('driver', { phone: '0712345671', code: invited.rider!.code })).r.status).toBe(401);
    for (let i = 0; i < 4; i++) await enter('rider', { phone: '0712345671', code: '00000000' });
    expect((await enter('rider', { phone: '0712345671', code: invited.rider!.code })).r.status).toBe(401);
    const fresh = await owner.post(`/admin/people/${invited.rider!.id}/code`);
    expect((await rider.get('/me')).status).toBe(401);
    rider = (await enter('rider', { phone: '0712345671', code: fresh.body.code })).c;
    expect((await rider.get('/me')).status).toBe(200);
    expect((await enter('admin', { code: 'si-namba-ya-mmiliki' })).r.status).toBe(401);
  });

  it('routes over the real streets, quickly', async () => {
    P = await w.places(rider);
    const map = (await rider.get<ZoneMap>('/zones/sumbawanga/map')).body;
    expect(map.attribution).toContain('OpenStreetMap');
    expect(map.roads.length).toBeGreaterThan(5000);
    const names = Object.keys(P);
    const started = Date.now();
    for (const [i, name] of names.entries()) {
      const [from, to] = [P[name]!, P[names[(i + 7) % names.length]!]!];
      const q = await w.quote(rider, from, to);
      expect(q.status, `${from.name} to ${to.name}: ${JSON.stringify(q.body).slice(0, 200)}`).toBe(200);
      // Both ends are moved to the nearest street, so a route may be a little shorter than the straight line.
      expect(q.body.metres, `${from.name} to ${to.name}`).toBeGreaterThan(haversineMetres(from, to) - 300);
      expect(q.body.metres, `${from.name} to ${to.name}`).toBeLessThan(haversineMetres(from, to) * 2 + 1200);
    }
    expect((Date.now() - started) / names.length).toBeLessThan(500);
  });

  it('runs a whole trip that nobody pays for', async () => {
    driver = (await enter('driver', { phone: '0712345672', code: invited.driver!.code })).c;
    const [from, to] = [P['Soko Kuu']!, P['Kituo cha Chanji']!];
    expect((await driver.get<DriverState>('/driver/state')).body.blockers).toEqual([]);
    expect((await w.online(driver, from)).status).toBe(200);
    const ride: Ride = await w.ride(rider, driver, from, to, 'COMPLETED');
    expect(ride.payment).toMatchObject({ status: 'WAIVED' });
    expect((await driver.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: 1000 })).status).toBe(409);
    expect((await driver.get<DriverState>('/driver/state')).body).toMatchObject({ ride: null, today: { trips: 1, commissionDebtTzs: 0 } });
    expect((await w.sql('SELECT count(*)::int AS n FROM ledger_entries')).rows[0].n).toBe(0);
    expect((await w.sql(`SELECT count(*)::int AS n FROM outbox WHERE topic IN ('regulator.trip', 'payment.initiate') OR last_error IS NOT NULL`)).rows[0].n).toBe(0);
    expect((await owner.get(`/admin/rides/${ride.id}`)).body.payment.status).toBe('WAIVED');
  });

  it('closes access at once', async () => {
    expect((await owner.post(`/admin/people/${invited.driver!.id}/remove`)).status).toBe(200);
    expect((await driver.get('/me')).status).toBe(401);
    expect((await w.sql('SELECT count(*)::int AS n FROM shifts WHERE offline_at IS NULL')).rows[0].n).toBe(0);
    const me = (await owner.get('/me')).body;
    expect((await owner.post(`/admin/people/${me.id}/remove`)).status).toBe(404);
  });

  it('fails closed', async () => {
    await expect(setUpPilot({ APP_MODE: 'demo' })).rejects.toThrow('APP_MODE=pilot');
    await expect(setUpPilot({ APP_MODE: 'pilot', APP_SECRET: 'x'.repeat(40), OWNER_CODE: 'fupi' })).rejects.toThrow('OWNER_CODE');
    expect(() => loadConfig({ APP_MODE: 'pilot', APP_SECRET: `demo-${'x'.repeat(40)}`, DATABASE_URL: 'x' })).toThrow('demo value');
  });
});
