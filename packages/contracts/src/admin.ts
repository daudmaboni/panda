import { RIDE_STATES } from '@ride/domain';
import { z } from 'zod';
import { dayString, documentView, iso, latLng, paymentView, phoneInput, reason, tzs, uuid, vehicleClass, vehicleView } from './schemas';

export const metricsSchema = z.object({
  date: z.string(),
  requests: z.int(), pending: z.int(), completed: z.int(), cancelled: z.int(), noDriver: z.int(),
  /** Completed divided by all requests that have an outcome. null when there is no sample. */
  completionRate: z.number().nullable(),
  arrival: z.object({ samples: z.int(), medianSeconds: z.int().nullable(), p90Seconds: z.int().nullable() }),
  driversOnline: z.int(), driversFree: z.int(), openCases: z.int(), criticalCases: z.int(),
  byClass: z.array(z.object({ vehicleClass, trips: z.int(), grossTzs: tzs, commissionTzs: tzs, driverTzs: tzs, paidTzs: tzs })),
  hourly: z.array(z.object({ hour: z.int(), requests: z.int(), completed: z.int() })),
});
export type Metrics = z.infer<typeof metricsSchema>;

export const trialPerson = z.object({
  id: uuid, name: z.string().nullable(), phoneMasked: z.string(), kind: z.enum(['RIDER', 'DRIVER']), plate: z.string().nullable(), active: z.boolean(), locked: z.boolean(), lastSeenAt: iso.nullable(), trips: z.int(),
});
export type TrialPerson = z.infer<typeof trialPerson>;
export const personalCode = z.object({ id: uuid, name: z.string(), kind: z.enum(['RIDER', 'DRIVER']), code: z.string() });
export type PersonalCode = z.infer<typeof personalCode>;
export const trialInvite = z.object({
  name: z.string().trim().min(2).max(60), phone: phoneInput,
  /** Present for a driver. The owner has seen the papers and the helmets in person; no copies are kept. */
  driver: z.object({
    licenceNo: z.string().trim().min(3).max(30), licenceExpires: dayString, insuranceExpires: dayString,
    plate: z.string().trim().min(4).max(15).transform((v) => v.toUpperCase().replace(/\s+/g, ' ')), vehicleClass, colour: z.string().trim().min(2).max(30), sighted: z.literal(true),
  }).optional(),
});

export const adminDriver = z.object({
  id: uuid, name: z.string().nullable(), phoneMasked: z.string(), status: z.string(), statusReason: z.string().nullable(), zone: z.string().nullable(),
  licenceNo: z.string().nullable(), online: z.boolean(), rating: z.number().nullable(), trips: z.int(),
  documents: z.array(documentView), vehicles: z.array(vehicleView.extend({ checkStatus: z.string().nullable(), helmets: z.int(), ownerConsent: z.boolean() })),
});
export type AdminDriver = z.infer<typeof adminDriver>;
export const reviewBody = z.object({
  subject: z.enum(['DRIVER', 'VEHICLE', 'DOCUMENT']), subjectId: uuid, decision: z.enum(['APPROVED', 'REJECTED', 'SUSPENDED']), reason,
}).refine((r) => r.subject !== 'DOCUMENT' || r.decision !== 'SUSPENDED', { path: ['decision'], message: 'Hati hukubaliwa au hukataliwa tu.' });

export const adminRideRow = z.object({
  id: uuid, code: z.string(), state: z.enum(RIDE_STATES), vehicleClass, fromLabel: z.string(), toLabel: z.string(), driverName: z.string().nullable(), plate: z.string().nullable(),
  fareTzs: tzs.nullable(), fareStatus: z.string(), paymentStatus: z.string().nullable(), requestedAt: iso, closeReason: z.string().nullable(), gps: z.enum(['FRESH', 'STALE', 'NONE']).nullable(),
});
export type AdminRideRow = z.infer<typeof adminRideRow>;
export const adminRideQuery = z.object({
  q: z.string().trim().max(60).optional(), date: dayString.optional(), state: z.enum(RIDE_STATES).optional(), review: z.coerce.boolean().optional(),
  cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const adminRide = adminRideRow.extend({
  riderName: z.string().nullable(), riderPhoneMasked: z.string(), seats: z.int(), path: z.array(latLng), track: z.array(latLng), pickupNote: z.string().nullable(),
  metres: z.int(), seconds: z.int(), measuredMetres: z.int().nullable(), measuredSeconds: z.int().nullable(), measurement: z.record(z.string(), z.unknown()).nullable(),
  estimatedFareTzs: tzs, finalFareTzs: tzs.nullable(), commissionTzs: tzs.nullable(), commissionBps: z.int(), ruleVersion: z.int(), pinLocked: z.boolean(),
  payment: paymentView.nullable(), reviewReason: z.string().nullable(), rating: z.object({ stars: z.int(), comment: z.string().nullable() }).nullable(),
  events: z.array(z.object({ seq: z.int(), type: z.string(), fromState: z.string().nullable(), toState: z.string().nullable(), actorRole: z.string(), data: z.record(z.string(), z.unknown()), at: iso })),
  offers: z.array(z.object({ driverName: z.string().nullable(), round: z.int(), status: z.string(), pickupMetres: z.int(), at: iso })),
  audit: z.array(z.object({ action: z.string(), actorName: z.string().nullable(), actorRole: z.string(), reason: z.string().nullable(), at: iso })),
  ledger: z.array(z.object({ kind: z.string(), account: z.string(), debit: tzs, credit: tzs, at: iso })),
  reportedToRegulator: z.boolean(),
});
export type AdminRide = z.infer<typeof adminRide>;
export const overrideBody = z.object({ action: z.enum(['ARRIVE', 'CANCEL', 'COMPLETE', 'UNLOCK_PIN']), reason });
export const fareDecisionBody = z.object({ amountTzs: z.int().min(0).max(10_000_000), reason });
export const paymentResolveBody = z.object({ reason });

export const financeSummary = z.object({
  date: z.string(),
  totals: z.object({ grossTzs: tzs, cashTzs: tzs, mobileTzs: tzs, commissionTzs: tzs, levyTzs: tzs, pendingTzs: tzs, disputed: z.int(), underReview: z.int(), refundsTzs: tzs }),
  trialBalance: z.array(z.object({ account: z.string(), debit: tzs, credit: tzs })), balanced: z.boolean(),
  drivers: z.array(z.object({ driverId: uuid, name: z.string().nullable(), commissionDebtTzs: tzs, payableTzs: tzs })),
  attention: z.array(z.object({ rideId: uuid, code: z.string(), status: z.string(), fareStatus: z.string(), amountTzs: tzs.nullable(), estimatedTzs: tzs, method: z.string(), reviewReason: z.string().nullable() })),
  adjustments: z.array(z.object({ id: uuid, rideId: uuid, code: z.string(), amountTzs: tzs, reason: z.string(), status: z.string(), requestedBy: z.string().nullable(), createdAt: iso })),
});
export type FinanceSummary = z.infer<typeof financeSummary>;
export const settlementBody = z.object({
  driverId: uuid, kind: z.enum(['COMMISSION_PAID', 'DRIVER_PAYOUT']), amountTzs: z.int().min(1).max(100_000_000), reference: z.string().trim().min(3).max(60), reason,
});
export const adjustmentBody = z.object({ rideId: uuid, amountTzs: z.int().min(1).max(10_000_000), reason });
export const decisionBody = z.object({ approve: z.boolean(), reason });

export const fareRates = z.object({
  minFareTzs: z.int().min(0).max(100_000), baseTzs: z.int().min(0).max(100_000), perKmTzs: z.int().min(0).max(100_000), perMinTzs: z.int().min(0).max(100_000),
  commissionBps: z.int().min(0).max(10_000), levyBps: z.int().min(0).max(10_000),
});
export const fareRuleView = fareRates.extend({
  id: uuid, zone: z.string(), vehicleClass, version: z.int(), shortTripMetres: z.int(), status: z.enum(['PROPOSED', 'APPROVED', 'REJECTED']), inForce: z.boolean(), validFrom: iso,
  reason: z.string(), proposedBy: z.string().nullable(), decidedBy: z.string().nullable(), examples: z.array(z.object({ metres: z.int(), seconds: z.int(), totalTzs: tzs })),
});
export type FareRuleView = z.infer<typeof fareRuleView>;
export const fareProposal = fareRates.extend({ zone: z.string().max(60), vehicleClass, validFrom: z.iso.datetime({ offset: true }), reason });
export const zoneSettings = z.object({
  searchRadiiM: z.array(z.int().min(100).max(30_000)).min(1).max(6), offerBatch: z.int().min(1).max(10), offerTtlS: z.int().min(5).max(120), searchTtlS: z.int().min(10).max(600),
  gpsStaleS: z.int().min(10).max(300), arriveRadiusM: z.int().min(20).max(1000), requireShiftPlan: z.boolean(), isActive: z.boolean(),
});
export const zoneView = zoneSettings.extend({ slug: z.string(), name: z.string(), city: z.string(), boundary: z.array(latLng), places: z.int(), drivers: z.int() });
export type ZoneView = z.infer<typeof zoneView>;
export const zoneUpdate = zoneSettings.extend({ boundary: z.array(latLng).min(3).max(200).optional(), reason });

export const adminCase = z.object({
  id: uuid, rideId: uuid.nullable(), rideCode: z.string().nullable(), category: z.string(), severity: z.enum(['CRITICAL', 'HIGH', 'NORMAL']), description: z.string(), status: z.enum(['OPEN', 'ACKNOWLEDGED', 'CLOSED']),
  reporterName: z.string().nullable(), assignee: z.string().nullable(), createdAt: iso, acknowledgedAt: iso.nullable(), escalatedAt: iso.nullable(), closedAt: iso.nullable(), resolution: z.string().nullable(),
  notes: z.array(z.object({ body: z.string(), author: z.string().nullable(), at: iso })),
});
export type AdminCase = z.infer<typeof adminCase>;
export const caseAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ACKNOWLEDGE') }),
  z.object({ action: z.literal('NOTE'), body: z.string().trim().min(2).max(1000) }),
  z.object({ action: z.literal('CLOSE'), resolution: reason }),
]);
export const shiftPlanBody = z.object({ driverId: uuid, startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }) })
  .refine((s) => Date.parse(s.endsAt) > Date.parse(s.startsAt), { path: ['endsAt'], message: 'Zamu iishe baada ya kuanza.' });
export const shiftPlanView = z.object({ id: uuid, driverId: uuid, driverName: z.string().nullable(), startsAt: iso, endsAt: iso });
export const auditRow = z.object({
  id: z.int(), actorName: z.string().nullable(), actorRole: z.string(), action: z.string(), subjectType: z.string(), subjectId: z.string().nullable(), reason: z.string().nullable(),
  before: z.unknown(), after: z.unknown(), at: iso,
});
export type AuditRow = z.infer<typeof auditRow>;
export const reconciliation = z.object({
  date: z.string(), completed: z.int(), reported: z.int(), missing: z.array(z.object({ rideId: uuid, code: z.string(), attempts: z.int(), lastError: z.string().nullable() })), matched: z.boolean(), sandbox: z.boolean(),
});
export type Reconciliation = z.infer<typeof reconciliation>;
