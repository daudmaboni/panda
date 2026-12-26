import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { LatLng } from '@ride/domain';
import type { DriverState, Place, Quote, Ride } from '@ride/contracts';
import { DEMO_ACCOUNTS } from '../../db/seeds/demo-accounts';
import { createPlatform, type Platform } from '../../apps/api/src/app';
import { loadConfig } from '../../apps/api/src/core/config';
import { dispatchTick } from '../../apps/api/src/modules/dispatch';
import { drainOutbox } from '../../apps/api/src/core/worker';
import { migrate } from '../../scripts/migrate';
import { setUpPilot } from '../../scripts/pilot-setup';
import { seed } from '../../scripts/seed';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://ride:ride@127.0.0.1:5433/postgres';
export type Reply<T = any> = { status: number; body: T; headers: Headers };

export class Client {
  cookie = '';
  constructor(readonly base: string, readonly app: 'rider' | 'driver' | 'admin') {}
  async call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply<T>> {
    const res = await fetch(`${this.base}${path.startsWith('/v1') ? path : `/v1${path}`}`, {
      method, headers: { 'content-type': 'application/json', 'x-app': this.app, cookie: this.cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie()[0];
    if (set) this.cookie = set.split(';')[0]!;
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: (text.startsWith('{') ? JSON.parse(text) : text) as T };
  }
  get<T = any>(path: string) { return this.call<T>('GET', path); }
  post<T = any>(path: string, body: unknown = {}, key: string = randomUUID()) { return this.call<T>('POST', path, body, { 'idempotency-key': key }); }
}

export const code = (r: Reply) => r.body.error?.code as string | undefined;

export class World {
  constructor(readonly platform: Platform, readonly base: string, private dbName: string) {}
  get pool() { return this.platform.context.pool; }
  get fakes() { return this.platform.context.fakes!; }
  /** Runs dispatch and deliveries by hand, so tests never wait on a clock. */
  async tick() { await dispatchTick(this.platform.context); while (await drainOutbox(this.platform.context)); }

  async login(name: string) {
    const a = DEMO_ACCOUNTS.find((x) => x.name.startsWith(name))!;
    const c = new Client(this.base, a.app);
    const { body: ch } = await c.post('/auth/otp/request', { phone: a.phone, app: a.app });
    const { body: codes } = await c.get(`/demo/codes?phone=${encodeURIComponent(a.phone)}`);
    const r = await c.post('/auth/otp/verify', { challengeId: ch.challengeId, code: codes.otp, ...(codes.totp ? { totp: codes.totp } : {}) });
    if (r.status !== 200) throw new Error(`login ${name}: ${JSON.stringify(r.body)}`);
    return Object.assign(c, { userId: r.body.id as string });
  }
  async places(c: Client) {
    const { body } = await c.get<{ items: Place[] }>('/places?zone=sumbawanga');
    return Object.fromEntries(body.items.map((p) => [p.name, p])) as Record<string, Place>;
  }
  async position(driver: Client, at: LatLng, over: { recordedAt?: Date; seq?: number; accuracyM?: number } = {}) {
    return driver.post('/driver/positions', { points: [{ lat: at.lat, lng: at.lng, accuracyM: over.accuracyM ?? 8, recordedAt: (over.recordedAt ?? new Date()).toISOString(), seq: over.seq ?? this.nextSeq() }] });
  }
  private seq = Date.now();
  nextSeq() { return ++this.seq; }
  async online(driver: Client, at: LatLng) {
    await this.position(driver, at);
    const { body: s } = await driver.get<DriverState>('/driver/state');
    return driver.post<DriverState>('/driver/availability', { online: true, vehicleId: s.vehicles[0]!.id });
  }
  async offline(driver: Client) { return driver.post('/driver/availability', { online: false }); }
  async quote(rider: Client, from: Place | LatLng, to: Place | LatLng, vehicleClass = 'BODA', seats = 1) {
    const stop = (p: any) => (p.id ? { placeId: p.id } : { lat: p.lat, lng: p.lng });
    return rider.post<Quote>('/quotes', { from: stop(from), to: stop(to), vehicleClass, seats });
  }
  async request(rider: Client, from: Place, to: Place, opts: { cls?: string; seats?: number; method?: 'CASH' | 'MOBILE' } = {}) {
    const q = await this.quote(rider, from, to, opts.cls ?? 'BODA', opts.seats ?? 1);
    const r = await rider.post<Ride>('/rides', { quoteId: q.body.quoteId, paymentMethod: opts.method ?? 'CASH' });
    if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    await this.tick();
    return r.body;
  }
  async offers(driver: Client) { return (await driver.get<DriverState>('/driver/state')).body.offers; }
  /** Drives a ride from request to the given state with one online driver. */
  async ride(rider: Client, driver: Client, from: Place, to: Place, until: 'ACCEPTED' | 'ARRIVED' | 'IN_PROGRESS' | 'COMPLETED', opts: { cls?: string; seats?: number; method?: 'CASH' | 'MOBILE' } = {}): Promise<Ride> {
    await this.position(driver, from);
    const ride = await this.request(rider, from, to, opts);
    const find = async () => (await this.offers(driver)).find((o) => o.rideId === ride.id);
    // A live worker may still be handing the offer out.
    let offer = await find();
    for (let i = 0; !offer && i < 40; i++) { await new Promise((r) => setTimeout(r, 100)); offer = await find(); }
    if (!offer) throw new Error('the driver got no offer');
    const must = (r: Reply<Ride>) => { if (r.status !== 200) throw new Error(`ride to ${until}: ${JSON.stringify(r.body)}`); return r; };
    let r = must(await driver.post<Ride>(`/offers/${offer.id}/accept`));
    if (until === 'ACCEPTED') return r.body;
    await this.position(driver, from);
    r = must(await driver.post(`/rides/${ride.id}/arrive`));
    if (until === 'ARRIVED') return r.body;
    const { body: seen } = await rider.get<Ride>(`/rides/${ride.id}`);
    r = must(await driver.post(`/rides/${ride.id}/start`, { pin: seen.pin }));
    if (until === 'IN_PROGRESS') return r.body;
    await this.drive(driver, ride);
    r = must(await driver.post(`/rides/${ride.id}/complete`, {}));
    await this.tick();
    return r.body;
  }
  async drive(driver: Client, ride: Ride, share = 1) {
    const stops = ride.path.slice(0, Math.max(2, Math.ceil(ride.path.length * share)));
    for (const p of stops) { await this.position(driver, p); await new Promise((r) => setTimeout(r, 15)); }
  }
  sql(text: string, args: unknown[] = []) { return this.pool.query(text, args); }
  async close() {
    await this.platform.close();
    await admin(`DROP DATABASE IF EXISTS ${this.dbName} WITH (FORCE)`);
  }
}

async function admin(sql: string) {
  const c = new pg.Client({ connectionString: ADMIN_URL });
  await c.connect();
  try { return await c.query(sql); } finally { await c.end(); }
}
export const databaseUrlFor = (name: string) => ADMIN_URL.replace(/\/[^/]*$/, `/${name}`);

/** `live` runs the background worker as in real use. Without it, tests move the clockwork themselves. */
export async function createWorld(env: Record<string, string> = {}, live = false): Promise<World> {
  const name = `ride_test_${randomUUID().slice(0, 8)}`;
  await admin(`CREATE DATABASE ${name}`);
  const url = databaseUrlFor(name);
  Object.assign(process.env, { APP_MODE: 'demo', APP_SECRET: 'test-secret-that-is-long-enough-for-config' });
  await migrate(url);
  await seed(url);
  const config = loadConfig({
    APP_MODE: 'demo', APP_SECRET: process.env.APP_SECRET, DATABASE_URL: url, OTP_RESEND_SECONDS: '0', OTP_MAX_PER_HOUR: '1000', AUTH_REQUESTS_PER_MINUTE: '1000', REQUESTS_PER_MINUTE: '100000', GPS_MAX_SPEED_KMH: '1000000', ...env,
  });
  const platform = await createPlatform(config, {}, { worker: live, quiet: true });
  if (!live) platform.context.wake = () => {};
  const port = await platform.listen(0);
  return new World(platform, `http://127.0.0.1:${port}`, name);
}

/** The private trial as the owner would run it: real map, personal codes, no demo people. */
export async function createPilotWorld(ownerCode: string, more: Record<string, string> = {}, live = false): Promise<World> {
  const name = `ride_test_${randomUUID().slice(0, 8)}`;
  await admin(`CREATE DATABASE ${name}`);
  const url = databaseUrlFor(name);
  const env = { APP_MODE: 'pilot', APP_SECRET: 'test-secret-that-is-long-enough-for-config', OWNER_CODE: ownerCode, DATABASE_URL: url, AUTH_REQUESTS_PER_MINUTE: '1000', REQUESTS_PER_MINUTE: '100000', GPS_MAX_SPEED_KMH: '1000000', ...more };
  await migrate(url);
  await setUpPilot(env, url);
  const platform = await createPlatform(loadConfig(env), {}, { worker: live, quiet: true });
  if (!live) platform.context.wake = () => {};
  return new World(platform, `http://127.0.0.1:${await platform.listen(0)}`, name);
}
