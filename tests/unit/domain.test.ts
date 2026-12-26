import { describe, expect, it } from 'vitest';
import {
  RIDE_STATES, applyBps, breakEven, calculateFare, canTransition, decideFinalFare, hasPermission, haversineMetres, maskPhone, measureTrack, normalizePhone, ratesOutsideCaps,
  refundLines, settlementLines, splitFare, toTzIso, tzDay, type FareRates, type LedgerLine,
} from '@ride/domain';

const BODA: FareRates = { minFareTzs: 1500, baseTzs: 450, perKmTzs: 450, perMinTzs: 100, shortTripMetres: 1000 };
const BAJAJI: FareRates = { minFareTzs: 3000, baseTzs: 600, perKmTzs: 800, perMinTzs: 100, shortTripMetres: 1000 };

describe('T02 fares', () => {
  it('prices 4 km in 12 minutes at 3,450 and 5,000', () => {
    expect(calculateFare(BODA, 4000, 720).totalTzs).toBe(3450);
    expect(calculateFare(BAJAJI, 4000, 720).totalTzs).toBe(5000);
  });
  it.each([[999, 1500, true], [1000, 1500, true], [1001, 1500, false]])('handles the 1 km boundary at %i m', (metres, total, short) => {
    const f = calculateFare(BODA, metres, 180);
    expect(f.totalTzs).toBe(total);
    expect(f.shortTrip).toBe(short);
  });
  it('charges a short trip the minimum however long it takes', () => expect(calculateFare(BODA, 1000, 7200).totalTzs).toBe(1500));
  it('prices the whole distance once a trip passes 1 km', () => expect(calculateFare(BODA, 1001, 1200).totalTzs).toBe(450 + 450 + 2000));
  it('rejects fractions and negatives', () => {
    expect(() => calculateFare(BODA, 10.5, 1)).toThrow(RangeError);
    expect(() => calculateFare(BODA, -1, 1)).toThrow(RangeError);
  });
  it('splits 4,000 at 12% into 480 and 3,520', () => expect(splitFare(4000, 1200)).toEqual({ commissionTzs: 480, driverTzs: 3520 }));
  it('never loses a shilling when splitting', () => {
    for (let fare = 0; fare < 3000; fare += 7) { const s = splitFare(fare, 1234); expect(s.commissionTzs + s.driverTzs).toBe(fare); }
  });
  it('reports the rates outside the caps', () => {
    const caps = { minFare: [1500, 2000], base: [400, 500], perKm: [400, 500], perMin: [90, 110], commissionBps: [1000, 2000], levyBps: [50, 100] } as any;
    expect(ratesOutsideCaps({ ...BODA, commissionBps: 1200, levyBps: 100 }, caps)).toEqual([]);
    expect(ratesOutsideCaps({ ...BODA, perKmTzs: 501, commissionBps: 900, levyBps: 100 }, caps)).toEqual(['perKmTzs', 'commissionBps']);
  });
});

describe('final fare policy', () => {
  const m = { metres: 4000, seconds: 720, reliable: true, endedNearDestination: true };
  it('keeps the quote at the destination, even after a detour', () => expect(decideFinalFare(3450, BODA, { ...m, metres: 9000 }, 'DESTINATION')).toMatchObject({ status: 'FINAL', amountTzs: 3450, basis: 'QUOTE' }));
  it('charges a measured shorter trip', () => expect(decideFinalFare(3450, BODA, { metres: 2000, seconds: 360, reliable: true, endedNearDestination: false }, 'RIDER_REQUEST')).toMatchObject({ amountTzs: 1950, basis: 'MEASURED' }));
  it('never exceeds the quote', () => expect(decideFinalFare(3450, BODA, { ...m, metres: 9000, endedNearDestination: false }, 'DESTINATION').amountTzs).toBe(3450));
  it('sends unmeasured and unsafe endings to a person', () => {
    expect(decideFinalFare(3450, BODA, { ...m, reliable: false }, 'DESTINATION')).toMatchObject({ status: 'REVIEW', amountTzs: null });
    expect(decideFinalFare(3450, BODA, m, 'SAFETY').status).toBe('REVIEW');
  });
});

describe('business model from the plan', () => {
  const base = { averageFareTzs: 4000, commissionBps: 1200, levyBps: 100, variableTzs: 90, fixedMonthlyTzs: 1_050_000, days: 30 };
  it.each([[40, -630_000], [80, -210_000], [100, 0], [150, 525_000], [200, 1_050_000]])('%i trips a day gives %i a month', (trips, result) => {
    expect(breakEven({ ...base, tripsPerDay: trips })).toMatchObject({ contributionTzs: 350, monthlyTzs: result, breakEvenTripsPerDay: 100 });
  });
  it('matches the 10% and 15% scenarios', () => {
    expect(breakEven({ ...base, commissionBps: 1000, tripsPerDay: 1 }).breakEvenTripsPerDay).toBe(130);
    expect(breakEven({ ...base, commissionBps: 1500, tripsPerDay: 1 }).breakEvenTripsPerDay).toBe(75);
  });
});

describe('ride states', () => {
  it('allows only the transitions in the specification', () => {
    const allowed = RIDE_STATES.flatMap((f) => RIDE_STATES.filter((t) => (['RIDER', 'DRIVER', 'OPS', 'SYSTEM'] as const).some((a) => canTransition(f, t, a))).map((t) => `${f}>${t}`));
    expect(allowed.sort()).toEqual([
      'ACCEPTED>ARRIVED', 'ACCEPTED>CANCELLED', 'ARRIVED>CANCELLED', 'ARRIVED>IN_PROGRESS', 'IN_PROGRESS>COMPLETED', 'SEARCHING>ACCEPTED', 'SEARCHING>CANCELLED', 'SEARCHING>NO_DRIVER',
    ]);
  });
  it('keeps each step with the right party', () => {
    expect(canTransition('ARRIVED', 'IN_PROGRESS', 'RIDER')).toBe(false);
    expect(canTransition('ARRIVED', 'IN_PROGRESS', 'OPS')).toBe(false);
    expect(canTransition('IN_PROGRESS', 'CANCELLED', 'OPS')).toBe(false);
  });
});

describe('ledger', () => {
  const totals = (l: LedgerLine[]) => [l.reduce((s, x) => s + x.debit, 0), l.reduce((s, x) => s + x.credit, 0)];
  const of = (l: LedgerLine[], a: string) => l.filter((x) => x.account === a).reduce((s, x) => s + x.debit - x.credit, 0);
  const s = { amountTzs: 4000, commissionBps: 1200, levyBps: 100, driverId: 'd' };
  it('books cash as commission owed', () => {
    const l = settlementLines({ ...s, method: 'CASH' });
    expect(of(l, 'DRIVER_COMMISSION_RECEIVABLE')).toBe(480);
    expect(of(l, 'COMMISSION_REVENUE')).toBe(-480);
    expect(totals(l)[0]).toBe(totals(l)[1]);
  });
  it('books mobile money as a payable to the driver', () => {
    const l = settlementLines({ ...s, method: 'MOBILE' });
    expect([of(l, 'PROVIDER_CLEARING'), of(l, 'DRIVER_PAYABLE'), of(l, 'COMMISSION_REVENUE'), of(l, 'LEVY_PAYABLE')]).toEqual([4000, -3520, -480, -40]);
  });
  it.each(['CASH', 'MOBILE'] as const)('partial refunds in %s reverse the booking exactly', (method) => {
    let done = 0;
    const lines = settlementLines({ ...s, amountTzs: 3457, method });
    for (const part of [1, 333, 999, 2124]) {
      const l = refundLines({ ...s, method, amountTzs: part, originalTzs: 3457, alreadyRefundedTzs: done });
      expect(totals(l)[0]).toBe(totals(l)[1]);
      lines.push(...l); done += part;
    }
    for (const a of new Set(lines.map((x) => x.account))) expect(of(lines, a)).toBe(0);
    expect(() => refundLines({ ...s, method, amountTzs: 1, originalTzs: 3457, alreadyRefundedTzs: 3457 })).toThrow();
  });
  it('rounds halves up', () => expect(applyBps(50, 100)).toBe(1));
});

describe('phones, time and permissions', () => {
  it.each(['0712345678', '712345678x', '+255712345678', '255 712 345 678', '0612-345-678'])('normalises %s', (p) => {
    expect(normalizePhone(p)).toBe(p.includes('x') ? null : p.startsWith('06') ? '+255612345678' : '+255712345678');
  });
  it('rejects landlines and foreign numbers', () => { expect(normalizePhone('0252802000')).toBeNull(); expect(normalizePhone('+254712345678')).toBeNull(); });
  it('masks phones', () => expect(maskPhone('+255712345678')).toBe('+25571•••••78'));
  it('T10 uses the Tanzanian day around midnight', () => {
    expect(tzDay(new Date('2026-12-26T20:59:59Z'))).toBe('2026-12-26');
    expect(tzDay(new Date('2026-12-26T21:00:00Z'))).toBe('2026-12-27');
    expect(toTzIso(new Date('2026-12-26T21:00:00Z'))).toBe('2026-12-27T00:00:00+03:00');
  });
  it('separates duties', () => {
    expect(hasPermission(['OWNER'], 'finance.write')).toBe(false);
    expect(hasPermission(['ACCOUNTANT'], 'finance.approve')).toBe(false);
    expect(hasPermission(['OWNER'], 'fares.approve')).toBe(false);
    expect(hasPermission(['DISPATCHER'], 'drivers.read')).toBe(false);
  });
});

describe('trip measurement', () => {
  const t0 = new Date('2026-01-01T09:00:00Z');
  const at = (s: number) => new Date(t0.getTime() + s * 1000);
  const p = (s: number, lng: number, accuracyM = 10) => ({ lat: -7.966, lng, recordedAt: at(s), accuracyM });
  const limits = { maxSpeedKmh: 120, maxGapSeconds: 120, maxAccuracyM: 100, maxStartDriftM: 500 };
  const start = { lat: -7.966, lng: 31.617 };
  it('adds up the path driven', () => {
    const r = measureTrack([p(0, 31.617), p(30, 31.619), p(60, 31.621)], start, t0, at(65), limits);
    expect(r.reliable).toBe(true);
    expect(r.metres).toBeCloseTo(haversineMetres(start, { lat: -7.966, lng: 31.621 }), -1);
  });
  it('drops an impossible jump', () => {
    const r = measureTrack([p(0, 31.617), p(10, 31.9), p(30, 31.619), p(60, 31.621)], start, t0, at(65), limits);
    expect(r).toMatchObject({ droppedPoints: 1, reliable: true });
    expect(r.metres).toBeLessThan(500);
  });
  it('does not invent a missing stretch', () => {
    expect(measureTrack([p(0, 31.617), p(300, 31.625)], start, t0, at(305), limits).reliable).toBe(false);
    expect(measureTrack([], start, t0, at(60), limits).reliable).toBe(false);
    expect(measureTrack([p(0, 31.617), p(20, 31.618)], start, t0, at(400), limits).reliable).toBe(false);
  });
});
