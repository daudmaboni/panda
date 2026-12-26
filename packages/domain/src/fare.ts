export const VEHICLE_CLASSES = ['BODA', 'BAJAJI'] as const;
export type VehicleClass = (typeof VEHICLE_CLASSES)[number];
export const VEHICLE_LABEL_SW: Record<VehicleClass, string> = { BODA: 'Bodaboda', BAJAJI: 'Bajaji' };

/** Passenger capacity is a safety/regulatory property of the class, not a price setting. */
export const CLASS_CAPACITY: Record<VehicleClass, number> = { BODA: 1, BAJAJI: 3 };

export interface FareRates {
  minFareTzs: number;
  baseTzs: number;
  perKmTzs: number;
  perMinTzs: number;
  /** Trips up to and including this distance cost exactly the minimum fare. */
  shortTripMetres: number;
}

export interface FareBreakdown {
  shortTrip: boolean;
  baseTzs: number;
  distanceTzs: number;
  timeTzs: number;
  minimumApplied: boolean;
  totalTzs: number;
}

const assertCount = (value: number, name: string) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative integer`);
};

/** Integer-only half-up rounding of numerator / denominator. */
export function divRound(numerator: number, denominator: number): number {
  assertCount(numerator, 'numerator');
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** The price covers the whole vehicle; it is never multiplied by the passenger count. */
export function calculateFare(rates: FareRates, metres: number, seconds: number): FareBreakdown {
  assertCount(metres, 'metres');
  assertCount(seconds, 'seconds');
  if (metres <= rates.shortTripMetres) {
    return { shortTrip: true, baseTzs: 0, distanceTzs: 0, timeTzs: 0, minimumApplied: true, totalTzs: rates.minFareTzs };
  }
  const distanceTzs = divRound(rates.perKmTzs * metres, 1000);
  const timeTzs = divRound(rates.perMinTzs * seconds, 60);
  const metered = rates.baseTzs + distanceTzs + timeTzs;
  return {
    shortTrip: false,
    baseTzs: rates.baseTzs,
    distanceTzs,
    timeTzs,
    minimumApplied: metered < rates.minFareTzs,
    totalTzs: Math.max(rates.minFareTzs, metered),
  };
}

export function applyBps(amountTzs: number, bps: number): number {
  assertCount(amountTzs, 'amountTzs');
  assertCount(bps, 'bps');
  return divRound(amountTzs * bps, 10_000);
}

export function splitFare(amountTzs: number, commissionBps: number) {
  const commissionTzs = applyBps(amountTzs, commissionBps);
  return { commissionTzs, driverTzs: amountTzs - commissionTzs };
}

export type EndReason = 'DESTINATION' | 'RIDER_REQUEST' | 'SAFETY';

export interface Measurement {
  metres: number;
  seconds: number;
  reliable: boolean;
  endedNearDestination: boolean;
}

export type FareDecision =
  | { status: 'FINAL'; amountTzs: number; basis: 'QUOTE' | 'MEASURED'; measuredTzs: number }
  | { status: 'REVIEW'; amountTzs: null; basis: 'UNRELIABLE' | 'SAFETY'; measuredTzs: number | null };

/**
 * Pilot policy: the accepted quote is a ceiling. A verified shorter trip that ended elsewhere is charged on
 * its measurement; anything that cannot be measured goes to a person. Nothing is ever charged above the quote.
 */
export function decideFinalFare(quotedTzs: number, rates: FareRates, m: Measurement, reason: EndReason): FareDecision {
  const measuredTzs = calculateFare(rates, m.metres, m.seconds).totalTzs;
  if (reason === 'SAFETY') return { status: 'REVIEW', amountTzs: null, basis: 'SAFETY', measuredTzs };
  if (!m.reliable) return { status: 'REVIEW', amountTzs: null, basis: 'UNRELIABLE', measuredTzs: null };
  if (!m.endedNearDestination && measuredTzs < quotedTzs) {
    return { status: 'FINAL', amountTzs: measuredTzs, basis: 'MEASURED', measuredTzs };
  }
  return { status: 'FINAL', amountTzs: quotedTzs, basis: 'QUOTE', measuredTzs };
}

export interface FareCaps {
  minFare: [number, number];
  base: [number, number];
  perKm: [number, number];
  perMin: [number, number];
  commissionBps: [number, number];
  levyBps: [number, number];
}

/** Returns the names of the rates that fall outside the caps stored for the zone. */
export function ratesOutsideCaps(
  r: FareRates & { commissionBps: number; levyBps: number },
  c: FareCaps,
): string[] {
  const checks: [string, number, [number, number]][] = [
    ['minFareTzs', r.minFareTzs, c.minFare], ['baseTzs', r.baseTzs, c.base], ['perKmTzs', r.perKmTzs, c.perKm],
    ['perMinTzs', r.perMinTzs, c.perMin], ['commissionBps', r.commissionBps, c.commissionBps], ['levyBps', r.levyBps, c.levyBps],
  ];
  return checks.filter(([, v, [lo, hi]]) => v < lo || v > hi).map(([name]) => name);
}

/** Business calculator used by the admin app. All inputs are planning assumptions. */
export function breakEven(i: { averageFareTzs: number; commissionBps: number; levyBps: number; variableTzs: number; fixedMonthlyTzs: number; days: number; tripsPerDay: number }) {
  const contributionTzs = applyBps(i.averageFareTzs, i.commissionBps) - applyBps(i.averageFareTzs, i.levyBps) - i.variableTzs;
  const monthlyTzs = contributionTzs * i.tripsPerDay * i.days - i.fixedMonthlyTzs;
  const tripsPerDay = contributionTzs > 0 ? Math.ceil(i.fixedMonthlyTzs / (contributionTzs * i.days)) : null;
  return { contributionTzs, monthlyTzs, breakEvenTripsPerDay: tripsPerDay };
}
