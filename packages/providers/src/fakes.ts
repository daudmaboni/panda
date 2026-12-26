import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { packRoad } from '@ride/domain';
import type {
  DocumentStore, GraphSource, MapProvider, NotificationProvider, PaymentProvider, PaymentWebhook, RegulatorProvider,
  SmsProvider, TripReport, VehicleCheckProvider, VehicleCheckResult,
} from './types';

const RING = 200;
const remember = <T>(list: T[], item: T) => { list.unshift(item); list.length = Math.min(list.length, RING); };
const sign = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('hex');
const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Keeps messages in memory for the demo inbox. Nothing leaves the process. */
export class FakeSms implements SmsProvider {
  readonly inbox: { to: string; text: string; reference: string; at: string }[] = [];
  async send(m: { to: string; text: string; reference: string }) {
    remember(this.inbox, { ...m, at: new Date().toISOString() });
    return { providerRef: `fake-sms-${randomUUID()}` };
  }
}

export class FakeNotifications implements NotificationProvider {
  readonly inbox: { userId: string; title: string; body: string; eventId: string }[] = [];
  async push(m: { userId: string; title: string; body: string; eventId: string }) {
    if (!this.inbox.some((x) => x.eventId === m.eventId && x.userId === m.userId)) remember(this.inbox, m);
  }
}

export class GraphMaps implements MapProvider {
  constructor(private graph: GraphSource) {}
  async basemap(zoneId: string) {
    const g = await this.graph(zoneId);
    const p = (id: string) => ({ lng: g.nodes[id]![0], lat: g.nodes[id]![1] });
    return { attribution: g.source ?? 'Ramani ya mfano, si vipimo halisi', roads: g.roads ?? g.edges.map(([a, b]) => packRoad(1, [p(a), p(b)])) };
  }
}

export class FakePayments implements PaymentProvider {
  readonly name = 'fake-mobile-money';
  private tx = new Map<string, Omit<PaymentWebhook, 'eventId'>>();
  constructor(private secret: string) {}

  async initiate(p: { merchantRef: string; amountTzs: number }) {
    const transactionRef = `FAKE-${p.merchantRef}`;
    if (!this.tx.has(transactionRef)) {
      this.tx.set(transactionRef, { transactionRef, merchantRef: p.merchantRef, amountTzs: p.amountTzs, currency: 'TZS', status: 'FAILED' });
    }
    return { transactionRef };
  }

  verifyWebhook(rawBody: string, signature: string | undefined) {
    if (!signature || !safeEqual(signature, sign(this.secret, rawBody))) return null;
    try { return JSON.parse(rawBody) as PaymentWebhook; } catch { return null; }
  }

  async getTransaction(ref: string) { return this.tx.get(ref) ?? null; }

  /** Test/demo control: plays the customer paying, and returns the signed webhook the provider would send. */
  simulateCustomerPayment(merchantRef: string, amountTzs: number, eventId: string = randomUUID()) {
    const t = { transactionRef: `FAKE-${merchantRef}`, merchantRef, amountTzs, currency: 'TZS', status: 'SUCCESS' as const };
    this.tx.set(t.transactionRef, t);
    const rawBody = JSON.stringify({ eventId, ...t });
    return { rawBody, signature: sign(this.secret, rawBody) };
  }
}

/** Plates containing "BATILI" are invalid and "KIMYA" plays an outage. Only DEMO plates are ever valid. */
export class FakeVehicleChecks implements VehicleCheckProvider {
  async check(v: { plate: string }): Promise<VehicleCheckResult> {
    const checkedAt = new Date();
    if (v.plate.includes('KIMYA')) return { status: 'UNAVAILABLE', checkedAt, reason: 'Huduma ya uhakiki haipatikani' };
    if (v.plate.startsWith('DEMO') && !v.plate.includes('BATILI')) return { status: 'VALID', checkedAt };
    return { status: 'INVALID', checkedAt, reason: 'Namba haipo kwenye orodha ya mfano' };
  }
}

export class FakeRegulator implements RegulatorProvider {
  readonly received = new Map<string, TripReport>();
  failNext = 0;
  async submitTrip(r: TripReport) {
    if (this.failNext > 0) { this.failNext--; throw new Error('Fake regulator outage'); }
    this.received.set(r.tripId, r);
    return { ackRef: `FAKE-ACK-${r.tripId}` };
  }
}

/** Serves generated placeholders. It has no upload path, so no real document can enter the system. */
export class FakeDocumentStore implements DocumentStore {
  constructor(private secret: string) {}
  signUrl(key: string, ttlSeconds: number) {
    const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
    return `/v1/files/${encodeURIComponent(key)}?expires=${expires}&signature=${sign(this.secret, `${key}:${expires}`)}`;
  }
  verify(key: string, expires: number, signature: string) {
    return expires * 1000 > Date.now() && safeEqual(signature, sign(this.secret, `${key}:${expires}`));
  }
  async read(key: string) {
    const label = key.replace(/[^\w/-]/g, '');
    const body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><rect width="640" height="400" fill="#f3f1ff"/><rect x="24" y="24" width="592" height="352" rx="16" fill="#fff" stroke="#4937d5" stroke-width="3" stroke-dasharray="10 8"/><text x="320" y="190" text-anchor="middle" font-family="sans-serif" font-size="30" font-weight="700" fill="#191b38">HATI YA MFANO</text><text x="320" y="230" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#60647a">${label}</text></svg>`;
    return { contentType: 'image/svg+xml', body };
  }
}
