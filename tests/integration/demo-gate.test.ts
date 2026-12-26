import { afterAll, beforeAll, expect, test } from 'vitest';
import { loadConfig } from '../../apps/api/src/core/config';
import { createWorld, type World } from './harness';

const PASSWORD = 'nenosiri-la-kujaribu';
let world: World;
beforeAll(async () => { world = await createWorld({ DEMO_PASSWORD: PASSWORD, TRUST_PROXY: 'true' }); });
afterAll(async () => { await world.close(); });

const open = (path: string, init: RequestInit = {}) => fetch(`${world.base}${path}`, { redirect: 'manual', ...init });
const enter = (code: string, to = '/abiria/', ip = '10.0.0.1') => open(`/demo-gate?to=${encodeURIComponent(to)}`, {
  method: 'POST', body: new URLSearchParams({ code }), headers: { 'x-forwarded-for': ip, 'x-forwarded-proto': 'https' },
});

test('without the password nothing but the health check answers', async () => {
  expect((await open('/healthz')).status).toBe(200);
  const page = await open('/dereva/');
  expect(page.status).toBe(401);
  expect(await page.text()).toContain('to=/dereva/');
  for (const path of ['/v1/demo/accounts', '/v1/demo/codes?phone=%2B255600000021', '/v1/places?zone=sumbawanga', '/v1/admin/finance.csv']) expect((await open(path)).status, path).toBe(403);
  expect((await open('/v1/auth/otp/request', { method: 'POST', headers: { 'content-type': 'application/json', 'x-app': 'admin' }, body: '{}' })).status).toBe(403);
});

test('the right password opens the page that was asked for', async () => {
  const wrong = await enter('si-sahihi-kabisa');
  expect(wrong.status).toBe(401);
  expect(wrong.headers.getSetCookie()).toEqual([]);
  const ok = await enter(PASSWORD, '/admin/');
  expect([ok.status, ok.headers.get('location')]).toEqual([303, '/admin/']);
  const cookie = ok.headers.getSetCookie()[0]!;
  expect(cookie).toMatch(/HttpOnly.*Secure/);
  expect((await open('/v1/demo/accounts', { headers: { cookie: cookie.split(';')[0]! } })).status).toBe(200);
});

test('it never sends people to another site, and slows guessing down', async () => {
  expect((await enter(PASSWORD, 'https://example.com/')).headers.get('location')).toBe('/abiria/');
  expect((await enter(PASSWORD, '//example.com')).headers.get('location')).toBe('/abiria/');
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await enter(`kisio-${i}`, '/abiria/', '10.0.0.9')).status);
  expect(codes.at(-1)).toBe(429);
});

test('a demo behind a proxy refuses to start without a password', () => {
  const env = { APP_MODE: 'demo', APP_SECRET: 'x'.repeat(40), DATABASE_URL: 'postgres://x', TRUST_PROXY: 'true' };
  expect(() => loadConfig(env)).toThrow('DEMO_PASSWORD');
  expect(() => loadConfig({ ...env, DEMO_PASSWORD: 'fupi' })).toThrow('DEMO_PASSWORD');
  expect(loadConfig({ ...env, DEMO_PASSWORD: PASSWORD }).demoPassword).toBe(PASSWORD);
});
