import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminDriver, DriverReport, DriverState, FinanceSummary, Place, RealtimeEvent, Ride } from '@ride/contracts';
import { tzDay } from '@ride/domain';
import { documentSweep, escalateIncidents } from '../../apps/api/src/core/worker';
import { backupCheck } from '../../scripts/backup-check';
import { importZone, readZone, type DrawnZone } from '../../scripts/lib';
import { Client, code, createWorld, databaseUrlFor, type World } from './harness';

type User = Client & { userId: string };
let w: World;
let neema: User, baraka: User, amani: User, juma: User, elia: User, fatuma: User;
let owner: User, ops: User, reviewer: User, dispatcher: User, accountant: User;
let P: Record<string, Place>;
let from: Place, to: Place;

beforeAll(async () => {
  w = await createWorld();
  [neema, baraka, amani, juma, elia, fatuma, owner, ops, reviewer, dispatcher, accountant] = await Promise.all(
    ['Neema', 'Baraka', 'Amani', 'Juma', 'Elia', 'Fatuma', 'Mmiliki', 'Uendeshaji', 'Mhakiki', 'Mhudumu', 'Mhasibu'].map((n) => w.login(n))) as any;
  P = await w.places(neema);
  [from, to] = [P['Soko la Matola']!, P.Chanji!];
});
afterAll(() => w.close());

const finance = async () => (await accountant.get<FinanceSummary>('/admin/finance')).body;
const events = async (id: string, type: string) => (await w.sql('SELECT count(*) AS n FROM ride_events WHERE ride_id = $1 AND type = $2', [id, type])).rows[0].n;
const settlements = async (id: string) => (await w.sql(`SELECT count(*) AS n FROM ledger_transactions WHERE ride_id = $1 AND kind = 'RIDE_SETTLEMENT'`, [id])).rows[0].n;

describe('T07 GPS and lost connections', () => {
  it('never replaces a newer position with an older one, and shows old data as old', async () => {
    await w.online(amani, from);
    const ride = await w.ride(neema, amani, from, to, 'ACCEPTED');
    await w.position(amani, to, { recordedAt: new Date(Date.now() - 30_000) });
    let seen = (await neema.get<Ride>(`/rides/${ride.id}`)).body;
    expect(seen.driver!.position).toMatchObject({ lat: from.lat, stale: false });
    await w.position(amani, to, { seq: 5 });
    seen = (await neema.get<Ride>(`/rides/${ride.id}`)).body;
    expect(seen.driver!.position!.lat).toBeCloseTo(from.lat, 5);
    await w.sql(`UPDATE driver_positions SET recorded_at = now() - interval '46 seconds' WHERE driver_id = $1`, [amani.userId]);
    seen = (await neema.get<Ride>(`/rides/${ride.id}`)).body;
    expect(seen.driver).toMatchObject({ position: { stale: true }, etaSeconds: null });
    await neema.post(`/rides/${ride.id}/cancel`, { reason: 'WAIT_TOO_LONG' });
  });
  it('accepts a queued batch once, whatever is sent again', async () => {
    const ride = await w.ride(neema, amani, from, to, 'IN_PROGRESS');
    const began = Date.now() + 5;
    const points = ride.path.map((p, i) => ({ ...p, accuracyM: 9, seq: w.nextSeq(), recordedAt: new Date(began + i * 20).toISOString() }));
    // The phone recorded these while it had no network, so they are in the past by the time they arrive.
    await new Promise((r) => setTimeout(r, 10 + points.length * 20));
    expect((await amani.post('/driver/positions', { points })).body.accepted).toBe(points.length);
    expect((await amani.post('/driver/positions', { points })).body.accepted).toBe(0);
    const key = randomUUID();
    const done = await Promise.all([1, 2, 3].map(() => amani.post<Ride>(`/rides/${ride.id}/complete`, {}, key)));
    expect(done.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await events(ride.id, 'ride.completed')).toBe(1);
    await amani.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: done[0]!.body.finalFareTzs });
  });
  it('sends an unmeasured trip to review and shows payment as waiting', async () => {
    const ride = await w.ride(neema, amani, from, to, 'IN_PROGRESS');
    const done = (await amani.post<Ride>(`/rides/${ride.id}/complete`)).body;
    expect(done).toMatchObject({ state: 'COMPLETED', fareStatus: 'REVIEW', finalFareTzs: null, commissionTzs: null, payment: { status: 'PENDING', underReview: true } });
    expect(code(await amani.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: 3000 }))).toBe('FARE_UNDER_REVIEW');
    expect(code(await accountant.post(`/admin/rides/${ride.id}/fare`, { amountTzs: ride.estimatedFareTzs + 1, reason: 'Jaribio la kuzidi' }))).toBe('AMOUNT_EXCEEDS_BALANCE');
    expect((await ops.post(`/admin/rides/${ride.id}/fare`, { amountTzs: 2000, reason: 'Sina ruhusa' })).status).toBe(403);
    expect((await accountant.post(`/admin/rides/${ride.id}/fare`, { amountTzs: 2000, reason: 'Pande zote zimekubali' })).status).toBe(200);
    expect((await amani.post<Ride>(`/rides/${ride.id}/cash-confirm`, { receivedTzs: 2000 })).body.payment!.status).toBe('PAID');
  });
  it('charges the measured fare when a trip ends early at the rider’s request', async () => {
    const ride = await w.ride(neema, amani, from, P['Stendi ya Katumba']!, 'IN_PROGRESS');
    await w.drive(amani, ride, 0.5);
    const done = (await amani.post<Ride>(`/rides/${ride.id}/complete`, { endReason: 'RIDER_REQUEST' })).body;
    expect(done).toMatchObject({ fareStatus: 'FINAL', fareBasis: 'MEASURED' });
    expect(done.finalFareTzs!).toBeLessThan(ride.estimatedFareTzs);
    await amani.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: done.finalFareTzs });
    const id = (await neema.get<Ride>(`/rides/${ride.id}`)).body.receiptId;
    const receipt = (await neema.get(`/receipts/${id}`)).body;
    expect(receipt.breakdown.totalTzs).toBe(done.finalFareTzs);
  });
  it('announces changes over an authenticated socket, with no personal data', async () => {
    const seen: RealtimeEvent[] = [];
    const connect = (c: Client, cookie = c.cookie) => io(w.base, { auth: { app: c.app }, extraHeaders: { cookie }, transports: ['websocket'], forceNew: true, reconnection: false });
    const mine = connect(neema), other = connect(baraka), none = connect(neema, '');
    const strangers: RealtimeEvent[] = [];
    mine.on('event', (e) => seen.push(e)); other.on('event', (e) => strangers.push(e));
    const refused = await new Promise<string>((r) => none.on('connect_error', (e) => r(e.message)));
    expect(refused).toBe('UNAUTHENTICATED');
    await Promise.all([mine, other].map((s) => new Promise<void>((r) => (s.connected ? r() : s.on('connect', () => r())))));
    const ride = await w.ride(neema, amani, from, to, 'COMPLETED');
    await new Promise((r) => setTimeout(r, 150));
    expect(new Set(seen.map((e) => e.type))).toEqual(new Set(['ride.updated', 'position.updated', 'payment.updated', 'receipt.ready']));
    const seqs = seen.filter((e) => e.type === 'ride.updated' && e.rideId === ride.id).map((e) => e.seq!);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    for (const e of seen) expect(Object.keys(e).filter((k) => !['eventId', 'type', 'rideId', 'seq', 'occurredAt'].includes(k))).toEqual([]);
    expect(strangers).toEqual([]);
    const closed = new Promise((r) => other.on('disconnect', r));
    await baraka.post('/auth/logout');
    await closed;
    mine.close();
    baraka = await w.login('Baraka') as User;
    await amani.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: ride.finalFareTzs });
  });
});

describe('T08 money', () => {
  it('books cash once when confirmations are repeated', async () => {
    const debt = (await amani.get<DriverState>('/driver/state')).body.today.commissionDebtTzs;
    const ride = await w.ride(neema, amani, from, to, 'COMPLETED');
    const tries = await Promise.all(Array.from({ length: 5 }, () => amani.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: ride.finalFareTzs })));
    expect(tries.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(await settlements(ride.id)).toBe(1);
    expect((await w.sql('SELECT count(*) AS n FROM receipts WHERE ride_id = $1', [ride.id])).rows[0].n).toBe(1);
    expect((await amani.get<DriverState>('/driver/state')).body.today.commissionDebtTzs).toBe(debt + ride.commissionTzs!);
  });
  it('opens a dispute when the cash differs, and an accountant closes it', async () => {
    const ride = await w.ride(neema, amani, from, to, 'COMPLETED');
    const r = await amani.post<Ride>(`/rides/${ride.id}/cash-confirm`, { receivedTzs: ride.finalFareTzs! - 500 });
    expect(r.body.payment!.status).toBe('DISPUTED');
    expect(await settlements(ride.id)).toBe(0);
    expect((await finance()).attention.map((a) => a.rideId)).toContain(ride.id);
    expect((await accountant.post(`/admin/rides/${ride.id}/payment/resolve`, { reason: 'Abiria alimalizia 500' })).status).toBe(200);
    expect(await settlements(ride.id)).toBe(1);
  });
  it('marks mobile money as paid once, and only after an authentic, matching confirmation', async () => {
    await w.online(juma, from);
    const ride = await w.ride(neema, juma, from, to, 'COMPLETED', { cls: 'BAJAJI', seats: 3, method: 'MOBILE' });
    const send = (h: { rawBody: string; signature: string }) => fetch(`${w.base}/v1/webhooks/payments`, { method: 'POST', body: h.rawBody, headers: { 'x-signature': h.signature } });
    const status = async () => (await neema.get<Ride>(`/rides/${ride.id}`)).body.payment!;
    const forged = JSON.stringify({ eventId: 'x', transactionRef: `FAKE-${ride.code}`, merchantRef: ride.code, amountTzs: ride.finalFareTzs, currency: 'TZS', status: 'SUCCESS' });
    expect((await send({ rawBody: forged, signature: 'a'.repeat(64) })).status).toBe(401);

    const wrong = w.fakes.payments.simulateCustomerPayment(ride.code, ride.finalFareTzs! - 100);
    expect(await (await send(wrong)).json()).toEqual({ outcome: 'AMOUNT_MISMATCH' });
    expect(await status()).toMatchObject({ status: 'PENDING', underReview: true });
    expect(await settlements(ride.id)).toBe(0);

    const good = w.fakes.payments.simulateCustomerPayment(ride.code, ride.finalFareTzs!);
    const outcomes = await Promise.all([1, 2, 3, 4].map(async () => ((await (await send(good)).json()) as any).outcome));
    expect(outcomes.sort()).toEqual(['DUPLICATE', 'DUPLICATE', 'DUPLICATE', 'PAID']);
    const later = w.fakes.payments.simulateCustomerPayment(ride.code, ride.finalFareTzs!);
    expect(await (await send(later)).json()).toEqual({ outcome: 'ALREADY_PAID' });
    expect(await status()).toMatchObject({ status: 'PAID', underReview: false });
    expect(await settlements(ride.id)).toBe(1);
    expect((await juma.get<DriverReport>('/driver/report')).body).toMatchObject({ payableTzs: ride.driverShareTzs, closingDebtTzs: 0 });
  });
  it('refunds only with a second person, and keeps the original booking', async () => {
    const ride = await w.ride(neema, amani, from, to, 'COMPLETED');
    await amani.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: ride.finalFareTzs });
    expect((await accountant.post('/admin/adjustments', { rideId: ride.id, amountTzs: 1000, reason: 'Njia ndefu bila sababu' })).status).toBe(200);
    expect(code(await accountant.post('/admin/adjustments', { rideId: ride.id, amountTzs: ride.finalFareTzs, reason: 'Inazidi nauli' }))).toBe('AMOUNT_EXCEEDS_BALANCE');
    const adj = (await finance()).adjustments.find((a) => a.rideId === ride.id)!;
    expect((await accountant.post(`/admin/adjustments/${adj.id}/decision`, { approve: true, reason: 'Najiidhinisha' })).status).toBe(403);
    expect((await owner.post(`/admin/adjustments/${adj.id}/decision`, { approve: true, reason: 'Nimekubali' })).status).toBe(200);
    const seen = (await neema.get<Ride>(`/rides/${ride.id}`)).body;
    expect((await neema.get(`/receipts/${seen.receiptId}`)).body).toMatchObject({ finalFareTzs: ride.finalFareTzs, netTzs: ride.finalFareTzs! - 1000, adjustments: [{ amountTzs: 1000 }] });
    expect((await w.sql(`SELECT corrects_id IS NOT NULL AS linked FROM ledger_transactions WHERE ride_id = $1 AND kind = 'REFUND'`, [ride.id])).rows).toEqual([{ linked: true }]);
  });
  it('lowers a debt only by money received, once per reference', async () => {
    const debt = (await finance()).drivers.find((d) => d.driverId === amani.userId)!.commissionDebtTzs;
    const pay = (amountTzs: number, reference: string) => accountant.post('/admin/settlements', { driverId: amani.userId, kind: 'COMMISSION_PAID', amountTzs, reference, reason: 'Malipo ya mwisho wa zamu' });
    expect(code(await pay(debt + 1, 'REF-1'))).toBe('AMOUNT_EXCEEDS_BALANCE');
    expect((await pay(debt, 'REF-1')).status).toBe(200);
    expect((await pay(1, 'REF-1')).status).toBe(409);
    const report = (await amani.get<DriverReport>('/driver/report')).body;
    expect(report).toMatchObject({ closingDebtTzs: 0, commissionPaidTzs: debt });
    expect(report.openingDebtTzs + report.newCommissionTzs - report.commissionReversedTzs - report.commissionPaidTzs).toBe(report.closingDebtTzs);
  });
  it('stays balanced, append-only and free of rider data in exports', async () => {
    const f = await finance();
    expect(f.balanced).toBe(true);
    await expect(w.sql('UPDATE ledger_entries SET debit = debit + 1 WHERE debit > 0')).rejects.toThrow(/append-only/);
    await expect(w.sql('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
    await expect(w.sql(`WITH t AS (INSERT INTO ledger_transactions (kind, reference) VALUES ('COMMISSION_PAID', 'bad') RETURNING id) INSERT INTO ledger_entries (transaction_id, account, debit, credit) SELECT id, 'COMPANY_CASH', 5, 0 FROM t`)).rejects.toThrow(/not balanced/);
    const csv = await accountant.call<string>('GET', '/admin/finance.csv');
    expect(csv.body).toMatch(/^code,completed_eat/);
    expect(csv.body).not.toMatch(/Neema|\+255/);
    expect((await dispatcher.call('GET', '/admin/finance.csv')).status).toBe(403);
  });
});

describe('T09 documents, vehicles and incidents', () => {
  it('keeps a driver with an expired document out, and says why', async () => {
    await w.position(fatuma, from);
    const s = (await fatuma.get<DriverState>('/driver/state')).body;
    const r = await fatuma.post('/driver/availability', { online: true, vehicleId: s.vehicles[0]!.id });
    expect(code(r)).toBe('DRIVER_NOT_ELIGIBLE');
    expect(r.body.error.details.blockers.join()).toMatch(/hati ya chombo/);
  });
  it('approves a new driver only step by step, and logs every document view', async () => {
    const get = async () => (await reviewer.get<{ items: AdminDriver[] }>('/admin/drivers')).body.items.find((d) => d.id === elia.userId)!;
    const review = (subject: string, subjectId: string, decision = 'APPROVED') => reviewer.post('/admin/reviews', { subject, subjectId, decision, reason: 'Imekaguliwa kwa majaribio' });
    let d = await get();
    expect(code(await review('DRIVER', elia.userId))).toBe('DOCUMENTS_INCOMPLETE');
    expect((await ops.post('/admin/reviews', { subject: 'DRIVER', subjectId: elia.userId, decision: 'APPROVED', reason: 'Sina ruhusa' })).status).toBe(403);
    const doc = d.documents[0]!;
    const { body: link } = await reviewer.post(`/admin/documents/${doc.id}/link`);
    const file = await fetch(w.base + link.url);
    expect([file.status, file.headers.get('content-type')]).toEqual([200, 'image/svg+xml; charset=utf-8']);
    expect((await fetch(w.base + link.url.replace(/signature=./, 'signature=z'))).status).toBe(403);
    expect((await w.sql(`SELECT count(*) AS n FROM audit_log WHERE action = 'document.viewed' AND subject_id = $1`, [doc.id])).rows[0].n).toBe(1);
    const car = d.vehicles[0]!;
    for (const x of [...d.documents, ...car.documents]) expect((await review('DOCUMENT', x.id)).status).toBe(200);
    await w.sql(`UPDATE vehicles SET plate = 'DEMO KIMYA' WHERE id = $1`, [car.id]);
    expect(code(await review('VEHICLE', car.id))).toBe('VEHICLE_CHECK_FAILED');
    expect((await get()).vehicles[0]).toMatchObject({ status: 'PENDING', checkStatus: 'UNAVAILABLE' });
    await w.sql(`UPDATE vehicles SET plate = 'DEMO 005' WHERE id = $1`, [car.id]);
    expect((await review('VEHICLE', car.id)).status).toBe(200);
    expect((await review('DRIVER', elia.userId)).status).toBe(200);
    expect((await w.online(elia, from)).body.online).toBe(true);
    d = await get();
    expect(d.online).toBe(true);
    await review('DRIVER', elia.userId, 'SUSPENDED');
    expect((await get()).online).toBe(false);
  });
  it('lets a new person apply as a driver without exposing anyone else’s plate', async () => {
    const c = new Client(w.base, 'driver');
    const { body: ch } = await c.post('/auth/otp/request', { phone: '0600000099', app: 'driver' });
    const { body: k } = await c.get(`/demo/codes?phone=${encodeURIComponent('+255600000099')}`);
    await c.post('/auth/otp/verify', { challengeId: ch.challengeId, code: k.otp });
    const vehicle = { plate: 'demo 001', vehicleClass: 'BODA', colour: 'Nyeupe', model: 'Mfano', seats: 1, helmets: 2, ownerConsent: true };
    const apply = (v: object) => c.post<DriverState>('/driver/application', { name: 'Tatu Mfano', zone: 'sumbawanga', licenceNo: 'DEMO-L-99', vehicle: { ...vehicle, ...v } });
    expect(code(await apply({}))).toBe('DUPLICATE');
    expect(code(await apply({ plate: 'demo 099', seats: 2 }))).toBe('VALIDATION');
    const s = (await apply({ plate: 'demo 099' })).body;
    expect(s).toMatchObject({ status: 'PENDING', applied: true, vehicles: [{ plate: 'DEMO 099' }] });
    const t = await c.post<DriverState>('/driver/documents', { type: 'INSURANCE', vehicleId: s.vehicles[0]!.id, expiresAt: '2030-01-01' });
    expect(t.body.vehicles[0]!.documents).toMatchObject([{ type: 'INSURANCE', status: 'PENDING' }]);
  });
  it('sends one notice at 30, 7 and 1 days and takes expired drivers offline', async () => {
    await w.online(juma, from);
    const set = (days: number) => w.sql(`UPDATE documents SET expires_at = now() + make_interval(hours => $2) WHERE subject_id = $1 AND type = 'IDENTITY'`, [juma.userId, days * 24 - 1]);
    const notices = async () => (await w.sql(`SELECT days_before FROM document_notices n JOIN documents d ON d.id = n.document_id WHERE d.subject_id = $1 ORDER BY 1 DESC`, [juma.userId])).rows.map((r) => r.days_before);
    for (const d of [30, 29, 7, 6, 1]) { await set(d); await documentSweep(w.platform.context); }
    expect(await notices()).toEqual([30, 7, 1]);
    expect((await juma.get<DriverState>('/driver/state')).body.online).toBe(true);
    await set(0);
    await documentSweep(w.platform.context);
    const s = (await juma.get<DriverState>('/driver/state')).body;
    expect(s.online).toBe(false);
    expect(s.blockers.join()).toMatch(/hati ya dereva/);
    await set(200);
  });
  it('holds a vehicle whose plate does not match', async () => {
    await w.online(juma, from);
    const ride = await w.ride(neema, juma, from, to, 'ACCEPTED', { cls: 'BAJAJI' });
    expect((await neema.post(`/rides/${ride.id}/cancel`, { reason: 'PLATE_MISMATCH' })).status).toBe(200);
    expect((await juma.get<DriverState>('/driver/state')).body.vehicles[0]).toMatchObject({ status: 'SUSPENDED' });
    await w.request(neema, from, to, { cls: 'BAJAJI' });
    expect(await w.offers(juma)).toEqual([]);
    await neema.post(`/rides/${(await neema.get('/rides/active')).body.ride.id}/cancel`, { reason: 'OTHER' });
    const cases = (await dispatcher.get('/admin/cases')).body.items;
    expect(cases.find((c: any) => c.rideId === ride.id)).toMatchObject({ category: 'PLATE_MISMATCH', severity: 'HIGH' });
  });
  it('escalates an unanswered emergency and tells the rider when a person has it', async () => {
    const ride = await w.ride(neema, amani, from, to, 'IN_PROGRESS');
    const sos = (await neema.post('/cases', { rideId: ride.id, category: 'EMERGENCY' })).body;
    expect(sos).toMatchObject({ status: 'OPEN', acknowledgedAt: null });
    await escalateIncidents(w.platform.context);
    expect((await dispatcher.get('/admin/cases')).body.items[0]).toMatchObject({ id: sos.id, severity: 'CRITICAL', escalatedAt: null });
    await w.sql(`UPDATE cases SET created_at = now() - interval '3 minutes' WHERE id = $1`, [sos.id]);
    await escalateIncidents(w.platform.context);
    expect((await dispatcher.get('/admin/cases')).body.items[0].escalatedAt).not.toBeNull();
    await dispatcher.post(`/admin/cases/${sos.id}`, { action: 'ACKNOWLEDGE' });
    expect((await neema.get('/cases')).body.items.find((x: any) => x.id === sos.id)).toMatchObject({ status: 'ACKNOWLEDGED' });
    expect((await dispatcher.post(`/admin/cases/${sos.id}`, { action: 'CLOSE', resolution: '' })).status).toBe(422);
    await dispatcher.post(`/admin/cases/${sos.id}`, { action: 'CLOSE', resolution: 'Abiria yuko salama, amepigiwa simu.' });
    const done = await amani.post<Ride>(`/rides/${ride.id}/complete`, { endReason: 'SAFETY' });
    expect(done.body.fareStatus).toBe('REVIEW');
    await accountant.post(`/admin/rides/${ride.id}/fare`, { amountTzs: 0, reason: 'Safari ilikatishwa kwa usalama' });
    expect((await neema.get<Ride>(`/rides/${ride.id}`)).body.payment!.status).toBe('PAID');
  });
  it('hands a trip in progress to a person when its driver is suspended', async () => {
    const ride = await w.ride(neema, amani, from, to, 'IN_PROGRESS');
    const decide = (decision: string) => reviewer.post('/admin/reviews', { subject: 'DRIVER', subjectId: amani.userId, decision, reason: 'Jaribio la kusimamisha' });
    await decide('SUSPENDED');
    expect((await neema.get<Ride>(`/rides/${ride.id}`)).body.state).toBe('IN_PROGRESS');
    expect((await dispatcher.get('/admin/cases')).body.items.some((c: any) => c.rideId === ride.id && c.category === 'SAFETY')).toBe(true);
    await w.drive(amani, ride);
    const done = (await amani.post<Ride>(`/rides/${ride.id}/complete`)).body;
    await amani.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: done.finalFareTzs });
    await decide('APPROVED');
    await w.online(amani, from);
  });
});

describe('prices, zones and rosters are data', () => {
  const proposal = { zone: 'sumbawanga', vehicleClass: 'BODA', minFareTzs: 1600, baseTzs: 500, perKmTzs: 500, perMinTzs: 110, commissionBps: 1500, levyBps: 100, validFrom: new Date().toISOString(), reason: 'Jaribio la bei mpya' };
  it('needs a proposal inside the caps and a second person; open quotes keep their price', async () => {
    expect(code(await owner.post('/admin/fares', { ...proposal, perKmTzs: 600 }))).toBe('FARE_OUTSIDE_CAPS');
    const old = (await w.quote(neema, from, to)).body;
    const rule = (await owner.post('/admin/fares', proposal)).body;
    expect(rule).toMatchObject({ version: 2, status: 'PROPOSED', inForce: false, examples: [{ totalTzs: 1600 }, { totalTzs: 500 + 2000 + 1320 }, {}] });
    expect((await w.quote(neema, from, to)).body.ruleVersion).toBe(1);
    expect((await owner.post(`/admin/fares/${rule.id}/decision`, { approve: true, reason: 'Najiidhinisha' })).status).toBe(403);
    expect((await reviewer.post(`/admin/fares/${rule.id}/decision`, { approve: true, reason: 'Nimekagua mifano' })).status).toBe(200);
    expect((await w.quote(neema, from, to)).body.ruleVersion).toBe(2);
    const ride = (await neema.post<Ride>('/rides', { quoteId: old.quoteId, paymentMethod: 'CASH' })).body;
    expect(ride.estimatedFareTzs).toBe(old.totalTzs);
    await neema.post(`/rides/${ride.id}/cancel`, { reason: 'OTHER' });
  });
  it('opens a new town with data only', async () => {
    const z = readZone('db/seeds/zones/mpanda.json') as DrawnZone;
    const [a, b] = ['A', 'B'].map((k) => ({ lng: z.origin.lng + z.nodesKm[k]![0] / 110.6, lat: z.origin.lat + z.nodesKm[k]![1] / 110.574 }));
    expect(code(await w.quote(neema, a!, b!))).toBe('OUTSIDE_ZONE');
    const zone = (await owner.get('/admin/zones')).body.items.find((x: any) => x.slug === 'mpanda');
    const { slug: _s, name: _n, city: _c, boundary: _b, places: _p, drivers: _d, ...settings } = zone;
    expect((await owner.call('PUT', '/admin/zones/mpanda', { ...settings, isActive: true, reason: 'Kufungua Mpanda kwa majaribio' }, { 'idempotency-key': randomUUID() })).status).toBe(200);
    expect((await w.quote(neema, a!, b!)).body.totalTzs).toBeGreaterThan(1500);
    expect(code(await w.quote(neema, from, a!))).toBe('OUTSIDE_ZONE');
  });
  it('imports another town from a file, switched off until the owner opens it', async () => {
    const z = { ...readZone('db/seeds/zones/mpanda.json'), slug: 'mbeya', name: 'Mbeya (mfano)', city: 'Mbeya', origin: { lat: -8.9, lng: 33.45 } };
    await importZone(w.pool as any, z);
    const items = (await owner.get('/admin/zones')).body.items;
    expect(items.find((x: any) => x.slug === 'mbeya')).toMatchObject({ isActive: false, places: 3 });
  });
  it('refuses overlapping shifts and one vehicle with two drivers', async () => {
    const plan = (h: number, len: number) => ops.post('/admin/shift-plans', { driverId: amani.userId, startsAt: new Date(Date.now() + h * 3.6e6).toISOString(), endsAt: new Date(Date.now() + (h + len) * 3.6e6).toISOString() });
    expect((await plan(24, 8)).status).toBe(200);
    expect((await plan(30, 4)).status).toBe(409);
    const s = (await amani.get<DriverState>('/driver/state')).body;
    await w.sql('INSERT INTO driver_vehicles VALUES ($1, $2, true)', [juma.userId, s.vehicles[0]!.id]);
    await w.offline(juma);
    await w.position(juma, from);
    expect(code(await juma.post('/driver/availability', { online: true, vehicleId: s.vehicles[0]!.id }))).toBe('VEHICLE_IN_USE');
  });
});

describe('sign-in', () => {
  it('locks a code after five wrong tries and never accepts it twice', async () => {
    const c = new Client(w.base, 'rider');
    const ask = async () => ({ id: (await c.post('/auth/otp/request', { phone: '0600000050', app: 'rider' })).body.challengeId, otp: (await c.get(`/demo/codes?phone=${encodeURIComponent('+255600000050')}`)).body.otp });
    const a = await ask();
    for (let i = 0; i < 5; i++) expect((await c.post('/auth/otp/verify', { challengeId: a.id, code: a.otp === '000000' ? '111111' : '000000' })).status).toBe(401);
    expect((await c.post('/auth/otp/verify', { challengeId: a.id, code: a.otp })).status).toBe(401);
    const b = await ask();
    expect((await c.post('/auth/otp/verify', { challengeId: b.id, code: b.otp })).status).toBe(200);
    expect((await c.post('/auth/otp/verify', { challengeId: b.id, code: b.otp })).status).toBe(401);
  });
  it('needs a second factor and an admin role for the admin app', async () => {
    const c = new Client(w.base, 'admin');
    const login = async (phone: string, useTotp: boolean) => {
      const { body: ch } = await c.post('/auth/otp/request', { phone, app: 'admin' });
      const { body: k } = await c.get(`/demo/codes?phone=${encodeURIComponent(phone)}`);
      return c.post('/auth/otp/verify', { challengeId: ch.challengeId, code: k.otp, ...(useTotp ? { totp: k.totp } : {}) });
    };
    expect(code(await login('+255600000021', false))).toBe('TOTP_INVALID');
    expect(code(await login('+255600000001', false))).toBe('FORBIDDEN');
  });
  it('limits how often a code can be requested, and refuses changes without the app header', async () => {
    const strict = await createWorld({ OTP_RESEND_SECONDS: '30', AUTH_REQUESTS_PER_MINUTE: '4' });
    try {
      const c = new Client(strict.base, 'rider');
      const ask = (phone: string) => c.post('/auth/otp/request', { phone, app: 'rider' });
      expect((await ask('0600000060')).status).toBe(200);
      const again = await ask('0600000060');
      expect([again.status, again.body.error.retryable]).toEqual([429, true]);
      await ask('0600000061'); await ask('0600000062');
      expect((await ask('0600000063')).status).toBe(429);
      expect((await c.call('POST', '/auth/logout', {}, { 'x-app': '' })).status).toBe(403);
    } finally { await strict.close(); }
  });
});

describe('T10 regulator, days and restore', () => {
  it('retries an outage without reporting twice, and shows the difference meanwhile', async () => {
    await w.tick();
    w.fakes.regulator.failNext = 1;
    const ride = await w.ride(neema, amani, from, to, 'COMPLETED');
    await amani.post(`/rides/${ride.id}/cash-confirm`, { receivedTzs: ride.finalFareTzs });
    let r = (await ops.get('/admin/regulator')).body;
    expect(r.matched).toBe(false);
    expect(r.missing).toMatchObject([{ rideId: ride.id, attempts: 1, lastError: 'Fake regulator outage' }]);
    await w.sql(`UPDATE outbox SET next_at = now() WHERE sent_at IS NULL`);
    await w.tick();
    await w.sql(`INSERT INTO outbox (topic, payload) VALUES ('regulator.trip', $1)`, [JSON.stringify({ rideId: ride.id })]);
    await w.tick();
    r = (await ops.get('/admin/regulator')).body;
    expect(r).toMatchObject({ matched: true, missing: [] });
    expect(r.completed).toBe(r.reported);
    expect(w.fakes.regulator.received.get(ride.id)).toMatchObject({ rating: null, vehiclePlate: 'DEMO 001', fareTzs: ride.finalFareTzs, driverAmountTzs: ride.driverShareTzs, startedAt: expect.stringMatching(/\+03:00$/) });
  });
  it('puts trips on both sides of midnight on the right Tanzanian day', async () => {
    const { rows } = await w.sql(`SELECT id FROM rides WHERE state = 'COMPLETED' AND fare_status = 'FINAL' LIMIT 2`);
    await w.sql(`UPDATE rides SET completed_at = '2026-11-10T20:59:59.900Z', started_at = '2026-11-10T20:40:00Z' WHERE id = $1`, [rows[0].id]);
    await w.sql(`UPDATE rides SET completed_at = '2026-11-10T21:00:00Z', started_at = '2026-11-10T20:50:00Z' WHERE id = $1`, [rows[1].id]);
    expect((await ops.get('/admin/regulator?date=2026-11-10')).body.completed).toBe(1);
    expect((await ops.get('/admin/regulator?date=2026-11-11')).body.completed).toBe(1);
    const token = (await (await fetch(`${w.base}/v1/sandbox/regulator/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: 'demo-regulator', client_secret: 'demo-regulator-secret' }) })).json() as any).access_token;
    const pull = async (day: string, t = token) => (await fetch(`${w.base}/v1/sandbox/regulator/trips?start=${day}&end=${day}`, { headers: { authorization: `Bearer ${t}` } }));
    const one = await (await pull('2026-11-11')).json() as any;
    expect([one.count, one.trips[0].tripId, one.trips[0].endedAt]).toEqual([1, rows[1].id, '2026-11-11T00:00:00+03:00']);
    expect((await pull('2026-11-11', 'x.y')).status).toBe(401);
  });
  it('counts metrics without hiding pending or failed requests', async () => {
    const m = (await owner.get(`/admin/metrics?date=${tzDay()}`)).body;
    expect(m.completed + m.cancelled + m.noDriver + m.pending).toBe(m.requests);
    expect(m.completionRate).toBeCloseTo(m.completed / (m.requests - m.pending), 6);
    expect(m.arrival.samples).toBeGreaterThan(3);
    expect(m.hourly.reduce((s: number, h: any) => s + h.requests, 0)).toBe(m.requests);
    for (const c of m.byClass) expect(c.commissionTzs + c.driverTzs).toBe(c.grossTzs);
  });
  it('restores a real backup with the same money and history', async () => {
    const { rows } = await w.sql('SELECT current_database() AS name');
    const r = await backupCheck(databaseUrlFor(rows[0].name), mkdtempSync(join(tmpdir(), 'ride-backup-')));
    expect(r.matches).toBe(true);
    expect((r.before as any).ledger.length).toBeGreaterThan(4);
  });
});
