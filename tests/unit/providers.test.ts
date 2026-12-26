import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FakeDocumentStore, FakePayments, FakeVehicleChecks, PRODUCTION_CREDENTIALS, createLiveProviders, shortestPath, type RoadGraph } from '@ride/providers';
import { haversineMetres } from '@ride/domain';
import { loadConfig } from '../../apps/api/src/core/config';
import { decrypt, derivePin, encrypt, totp } from '../../apps/api/src/core/crypto';

describe('production fails closed', () => {
  const secret = 'x'.repeat(40);
  it('names every missing credential', () => {
    expect(() => createLiveProviders({})).toThrow(/SMS_API_KEY.*PAYMENTS_WEBHOOK_SECRET.*REGULATOR_CLIENT_SECRET/);
  });
  it('still refuses when credentials exist but no approved adapter does', () => {
    const env = Object.fromEntries(Object.values(PRODUCTION_CREDENTIALS).flat().map((k) => [k, 'set']));
    expect(() => createLiveProviders(env)).toThrow(/No approved live adapter/);
  });
  it('rejects missing, short and demo secrets', () => {
    expect(() => loadConfig({})).toThrow(/APP_MODE.*APP_SECRET.*DATABASE_URL/s);
    expect(() => loadConfig({ APP_MODE: 'production', APP_SECRET: 'short', DATABASE_URL: 'x' })).toThrow(/32/);
    expect(() => loadConfig({ APP_MODE: 'production', APP_SECRET: `demo-${secret}`, DATABASE_URL: 'x' })).toThrow(/demo value/);
  });
  it('lets the brand change by setting', () => {
    expect(loadConfig({ APP_MODE: 'demo', APP_SECRET: secret, DATABASE_URL: 'x', BRAND_NAME: 'Twende' }).brand.name).toBe('Twende');
  });
});

describe('fake routing', () => {
  const graph: RoadGraph = { nodes: { a: [31.6, -7.96], b: [31.61, -7.96], c: [31.61, -7.95], far: [31.7, -7.9], far2: [31.71, -7.9] }, edges: [['a', 'b'], ['b', 'c'], ['far', 'far2']] };
  const at = (k: string) => ({ lng: graph.nodes[k]![0], lat: graph.nodes[k]![1] });
  it('follows roads instead of a straight line', () => {
    const r = shortestPath(graph, at('a'), at('c'))!;
    expect(r.metres).toBeGreaterThan(haversineMetres(at('a'), at('c')) * 1.3);
    expect(r.path).toHaveLength(3);
  });
  it('handles two points on one road', () => {
    const mid = { lng: 31.602, lat: -7.96 }, mid2 = { lng: 31.606, lat: -7.96 };
    expect(shortestPath(graph, mid, mid2)!.metres).toBeCloseTo(haversineMetres(mid, mid2), -1);
  });
  it('returns nothing without a road', () => {
    expect(shortestPath(graph, at('a'), at('far'))).toBeNull();
    expect(shortestPath(graph, at('a'), { lat: -7.5, lng: 31.6 })).toBeNull();
  });
});

describe('fakes', () => {
  it('signs webhooks and rejects changed ones', () => {
    const p = new FakePayments('s');
    const h = p.simulateCustomerPayment('SUM-1', 3450, 'e1');
    expect(p.verifyWebhook(h.rawBody, h.signature)).toMatchObject({ amountTzs: 3450 });
    expect(p.verifyWebhook(h.rawBody.replace('3450', '1'), h.signature)).toBeNull();
    expect(p.verifyWebhook(h.rawBody, undefined)).toBeNull();
  });
  it('plays valid, invalid and unavailable vehicle checks', async () => {
    const v = new FakeVehicleChecks();
    expect((await v.check({ plate: 'DEMO 001' })).status).toBe('VALID');
    expect((await v.check({ plate: 'MC 123 ABC' })).status).toBe('INVALID');
    expect((await v.check({ plate: 'DEMO KIMYA' })).status).toBe('UNAVAILABLE');
  });
  it('expires document links', () => {
    const d = new FakeDocumentStore('s');
    const url = new URL(d.signUrl('synthetic/x', -5), 'http://x');
    expect(d.verify('synthetic/x', Number(url.searchParams.get('expires')), url.searchParams.get('signature')!)).toBe(false);
  });
});

describe('crypto', () => {
  it('matches the RFC 6238 test vector', () => expect(totp(Buffer.from('12345678901234567890').toString('hex'), Math.floor(59 / 30))).toBe('287082'));
  it('encrypts with a fresh nonce', () => {
    const a = encrypt('k', 'siri');
    expect(a).not.toBe(encrypt('k', 'siri'));
    expect(decrypt('k', a)).toBe('siri');
    expect(() => decrypt('other', a)).toThrow();
  });
  it('derives stable four-digit PINs that differ per ride', () => {
    expect(derivePin('k', 'r1')).toMatch(/^\d{4}$/);
    expect(derivePin('k', 'r1')).toBe(derivePin('k', 'r1'));
    expect(new Set(Array.from({ length: 50 }, (_, i) => derivePin('k', `r${i}`))).size).toBeGreaterThan(40);
  });
});

it('the brand name appears in configuration, not in source code', () => {
  const brand = JSON.parse(readFileSync('config/brand.json', 'utf8'));
  const files = globSync(['apps/*/src/**/*.{ts,tsx}', 'packages/*/src/**/*.{ts,tsx}']);
  expect(files.length).toBeGreaterThan(20);
  for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toContain(brand.name);
});
