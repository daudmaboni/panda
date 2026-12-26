import { DOCUMENT_TYPES, RIDE_STATES, VEHICLE_CLASSES, normalizePhone } from '@ride/domain';
import { z } from 'zod';

export const uuid = z.uuid();
export const iso = z.string();
export const tzs = z.int();
export const latLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
export const vehicleClass = z.enum(VEHICLE_CLASSES);
export const appName = z.enum(['rider', 'driver', 'admin']);
export type AppName = z.infer<typeof appName>;
export const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)));
export const reason = z.string().trim().min(3).max(300);
export const ok = z.object({ ok: z.literal(true) });

export const phoneInput = z.string().transform((v, ctx) => {
  const phone = normalizePhone(v);
  if (!phone) { ctx.addIssue({ code: 'custom', message: 'Weka namba ya Tanzania, kwa mfano 0712 345 678.' }); return z.NEVER; }
  return phone;
});

export const metaSchema = z.object({
  brand: z.object({ name: z.string(), shortName: z.string() }),
  mode: z.enum(['demo', 'production']),
  zones: z.array(z.object({ slug: z.string(), name: z.string(), city: z.string() })),
  serverTime: iso,
});

export const otpRequest = z.object({ phone: phoneInput, app: appName });
export const otpChallenge = z.object({ challengeId: uuid, expiresAt: iso, resendAt: iso });
export const otpVerify = z.object({
  challengeId: uuid,
  code: z.string().regex(/^\d{6}$/),
  totp: z.string().regex(/^\d{6}$/).optional(),
});
export const meSchema = z.object({
  id: uuid, name: z.string().nullable(), phoneMasked: z.string(), app: appName, roles: z.array(z.string()),
});
export type Me = z.infer<typeof meSchema>;
export const meUpdate = z.object({ name: z.string().trim().min(2).max(60) });

export const placeSchema = z.object({
  id: uuid, name: z.string(), aliases: z.array(z.string()), lat: z.number(), lng: z.number(),
  pickupHint: z.string().nullable(), verified: z.boolean(),
});
export type Place = z.infer<typeof placeSchema>;
export const placesQuery = z.object({ zone: z.string().max(60), q: z.string().trim().max(60).default('') });
export const zoneMapSchema = z.object({
  slug: z.string(), name: z.string(), attribution: z.string(), boundary: z.array(latLng), roads: z.array(z.array(latLng)),
});
export type ZoneMap = z.infer<typeof zoneMapSchema>;

export const stopInput = z.union([z.object({ placeId: uuid }), latLng]);
export const quoteRequest = z.object({
  from: stopInput, to: stopInput, vehicleClass, seats: z.int().min(1).max(9),
});
const stop = latLng.extend({ label: z.string() });
export const breakdownSchema = z.object({
  shortTrip: z.boolean(), baseTzs: tzs, distanceTzs: tzs, timeTzs: tzs, minimumApplied: z.boolean(), totalTzs: tzs,
});
export const quoteSchema = z.object({
  quoteId: uuid, vehicleClass, seats: z.int(), from: stop, to: stop, path: z.array(latLng), metres: z.int(), seconds: z.int(),
  totalTzs: tzs, currency: z.literal('TZS'), breakdown: breakdownSchema, expiresAt: iso, ruleVersion: z.int(),
  pickupEtaSeconds: z.int().nullable(),
});
export type Quote = z.infer<typeof quoteSchema>;

export const paymentMethod = z.enum(['CASH', 'MOBILE']);
export const rideRequest = z.object({ quoteId: uuid, paymentMethod, pickupNote: z.string().trim().max(140).optional() });

export const positionView = latLng.extend({ recordedAt: iso, stale: z.boolean() });
export const paymentView = z.object({
  method: paymentMethod, status: z.enum(['PENDING', 'PAID', 'DISPUTED']), amountTzs: tzs.nullable(), underReview: z.boolean(), paidAt: iso.nullable(),
});
export const rideSchema = z.object({
  id: uuid, code: z.string(), state: z.enum(RIDE_STATES), version: z.int(), seq: z.int(), vehicleClass, seats: z.int(),
  from: stop, to: stop, path: z.array(latLng), pickupNote: z.string().nullable(), metres: z.int(), seconds: z.int(),
  estimatedFareTzs: tzs, breakdown: breakdownSchema, finalFareTzs: tzs.nullable(), fareStatus: z.enum(['ESTIMATE', 'FINAL', 'REVIEW']), fareBasis: z.string().nullable(),
  measuredMetres: z.int().nullable(), measuredSeconds: z.int().nullable(),
  payment: paymentView.nullable(), paymentMethod, receiptId: uuid.nullable(), refundedTzs: tzs,
  requestedAt: iso, searchExpiresAt: iso, acceptedAt: iso.nullable(), arrivedAt: iso.nullable(), startedAt: iso.nullable(),
  completedAt: iso.nullable(), closedAt: iso.nullable(), closedBy: z.string().nullable(), closeReason: z.string().nullable(),
  myRating: z.int().nullable(),
  messages: z.array(z.object({ id: uuid, mine: z.boolean(), body: z.string(), sentAt: iso })),
  supportPhone: z.string().nullable(),
  /** Rider only, and only until the trip starts. */
  pin: z.string().nullable(),
  /** Rider only. */
  driver: z.object({
    name: z.string(), rating: z.number().nullable(), ratingCount: z.int(), plate: z.string(), colour: z.string(), model: z.string(),
    position: positionView.nullable(), etaSeconds: z.int().nullable(),
  }).nullable(),
  /** Driver only. */
  rider: z.object({ name: z.string() }).nullable(),
  driverShareTzs: tzs.nullable(), commissionTzs: tzs.nullable(), commissionBps: z.int().nullable(), pinLocked: z.boolean(),
});
export type Ride = z.infer<typeof rideSchema>;
export const activeRideSchema = z.object({ ride: rideSchema.nullable() });

export const rideSummary = z.object({
  id: uuid, code: z.string(), state: z.enum(RIDE_STATES), vehicleClass, fromLabel: z.string(), toLabel: z.string(),
  fareTzs: tzs.nullable(), requestedAt: iso, myRating: z.int().nullable(),
});
export type RideSummary = z.infer<typeof rideSummary>;
export const cursorQuery = z.object({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) });
export const rideList = z.object({ items: z.array(rideSummary), nextCursor: z.string().nullable() });

const versioned = z.object({ expectedVersion: z.int().optional() });
export const RIDER_CANCEL_REASONS = ['CHANGED_MIND', 'WAIT_TOO_LONG', 'WRONG_PLACE', 'PLATE_MISMATCH', 'OTHER'] as const;
export const DRIVER_CANCEL_REASONS = ['RIDER_ABSENT', 'VEHICLE_FAULT', 'UNSAFE', 'TOO_MANY_PASSENGERS', 'OTHER'] as const;
export const CANCEL_REASON_SW: Record<string, string> = {
  CHANGED_MIND: 'Nimebadili mawazo', WAIT_TOO_LONG: 'Nimesubiri sana', WRONG_PLACE: 'Nilikosea mahali', PLATE_MISMATCH: 'Namba ya chombo ni tofauti',
  RIDER_ABSENT: 'Abiria hayupo', VEHICLE_FAULT: 'Chombo kimeharibika', UNSAFE: 'Si salama', TOO_MANY_PASSENGERS: 'Abiria wamezidi', OTHER: 'Sababu nyingine',
};
export const cancelBody = versioned.extend({ reason: z.enum([...new Set([...RIDER_CANCEL_REASONS, ...DRIVER_CANCEL_REASONS])]) });
export const arriveBody = versioned;
export const startBody = versioned.extend({ pin: z.string().regex(/^\d{4}$/, 'PIN ina tarakimu nne.') });
export const completeBody = versioned.extend({ endReason: z.enum(['DESTINATION', 'RIDER_REQUEST', 'SAFETY']).default('DESTINATION') });
export const cashConfirmBody = z.object({ receivedTzs: z.int().min(0).max(10_000_000) });
export const ratingBody = z.object({ stars: z.int().min(1).max(5), comment: z.string().trim().max(300).optional() });
export const messageBody = z.object({ body: z.string().trim().min(1).max(200) });
export const shareResult = z.object({ token: z.string(), expiresAt: iso });
export const sharedTrip = z.object({
  state: z.enum(RIDE_STATES), fromLabel: z.string(), toLabel: z.string(), driverName: z.string().nullable(), plate: z.string().nullable(),
  colour: z.string().nullable(), position: positionView.nullable(), expiresAt: iso,
});

export const receiptSchema = z.object({
  id: uuid, number: z.string(), rideId: uuid, rideCode: z.string(), issuedAt: iso, brandName: z.string(), sample: z.boolean(),
  vehicleClass, plate: z.string(), driverName: z.string(), fromLabel: z.string(), toLabel: z.string(), startedAt: iso, completedAt: iso,
  metres: z.int(), seconds: z.int(), breakdown: breakdownSchema, estimatedFareTzs: tzs, finalFareTzs: tzs.nullable(), fareBasis: z.string().nullable(),
  payment: paymentView, adjustments: z.array(z.object({ amountTzs: tzs, reason: z.string(), at: iso })), netTzs: tzs.nullable(), ruleVersion: z.int(),
});
export type Receipt = z.infer<typeof receiptSchema>;

export const CASE_CATEGORIES = ['EMERGENCY', 'PLATE_MISMATCH', 'SAFETY', 'LOST_ITEM', 'FARE', 'PAYMENT', 'PRIVACY', 'OTHER'] as const;
export const CASE_LABEL_SW: Record<string, string> = {
  EMERGENCY: 'Dharura', PLATE_MISMATCH: 'Namba ya chombo tofauti', SAFETY: 'Usalama', LOST_ITEM: 'Mali iliyopotea', FARE: 'Bei ya safari',
  PAYMENT: 'Malipo', PRIVACY: 'Taarifa zangu binafsi', OPERATIONS: 'Uendeshaji', OTHER: 'Jambo jingine',
};
export const caseBody = z.object({ rideId: uuid.optional(), category: z.enum(CASE_CATEGORIES), description: z.string().trim().max(1000).default('') });
export const caseView = z.object({
  id: uuid, rideId: uuid.nullable(), category: z.string(), status: z.enum(['OPEN', 'ACKNOWLEDGED', 'CLOSED']), description: z.string(),
  resolution: z.string().nullable(), createdAt: iso, acknowledgedAt: iso.nullable(),
});
export type CaseView = z.infer<typeof caseView>;

// Driver ----------------------------------------------------------------------
export const offerSchema = z.object({
  id: uuid, rideId: uuid, vehicleClass, seats: z.int(), fromArea: z.string(), toArea: z.string(), pickupMetres: z.int(), pickupSeconds: z.int(),
  metres: z.int(), seconds: z.int(), fareTzs: tzs, commissionTzs: tzs, driverShareTzs: tzs, paymentMethod, expiresAt: iso,
});
export type Offer = z.infer<typeof offerSchema>;
export const documentView = z.object({
  id: uuid, type: z.enum(DOCUMENT_TYPES), status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'REPLACED']), expiresAt: iso, reason: z.string().nullable(),
});
export const vehicleView = z.object({
  id: uuid, plate: z.string(), vehicleClass, seats: z.int(), colour: z.string(), model: z.string(), status: z.string(), statusReason: z.string().nullable(),
  documents: z.array(documentView),
});
export const driverState = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']), statusReason: z.string().nullable(), applied: z.boolean(),
  zone: z.object({ slug: z.string(), name: z.string() }).nullable(), documents: z.array(documentView), vehicles: z.array(vehicleView),
  online: z.boolean(), onlineVehicleId: uuid.nullable(), onlineSince: iso.nullable(),
  /** Things that stop the driver from getting work right now, in Swahili. */
  blockers: z.array(z.string()), gps: positionView.nullable(), lastPositionSeq: z.int(), offers: z.array(offerSchema), ride: rideSchema.nullable(),
  today: z.object({ trips: z.int(), grossTzs: tzs, driverShareTzs: tzs, commissionDebtTzs: tzs }), supportPhone: z.string().nullable(), serverTime: iso,
});
export type DriverState = z.infer<typeof driverState>;
export const driverApplication = z.object({
  name: z.string().trim().min(2).max(60), zone: z.string().max(60), licenceNo: z.string().trim().toUpperCase().min(4).max(30),
  vehicle: z.object({
    plate: z.string().trim().toUpperCase().min(4).max(15), vehicleClass, colour: z.string().trim().min(3).max(30), model: z.string().trim().min(2).max(40),
    seats: z.int().min(1).max(3), helmets: z.int().min(0).max(4), ownerConsent: z.boolean(),
  }).refine((v) => v.vehicleClass !== 'BODA' || v.seats === 1, { path: ['seats'], message: 'Boda hubeba abiria mmoja.' }),
});
export const documentSubmission = z.object({ type: z.enum(DOCUMENT_TYPES), vehicleId: uuid.optional(), expiresAt: dayString });
export const availabilityBody = z.discriminatedUnion('online', [
  z.object({ online: z.literal(true), vehicleId: uuid }), z.object({ online: z.literal(false) }),
]);
export const positionBatch = z.object({
  points: z.array(latLng.extend({ seq: z.int().min(0), accuracyM: z.number().min(0).max(10_000), recordedAt: z.iso.datetime({ offset: true }) })).min(1).max(200),
});
export const positionResult = z.object({ accepted: z.int(), lastSeq: z.int() });
export const dayQuery = z.object({ date: dayString.optional() });
export const driverReport = z.object({
  date: z.string(), trips: z.array(z.object({ rideId: uuid, code: z.string(), completedAt: iso, fareTzs: tzs.nullable(), commissionTzs: tzs.nullable(), driverShareTzs: tzs.nullable(), method: paymentMethod, paymentStatus: z.string() })),
  grossTzs: tzs, cashReceivedTzs: tzs, openingDebtTzs: tzs, newCommissionTzs: tzs, commissionReversedTzs: tzs, commissionPaidTzs: tzs, closingDebtTzs: tzs,
  mobilePendingTzs: tzs, payableTzs: tzs, paidOutTzs: tzs,
});
export type DriverReport = z.infer<typeof driverReport>;
