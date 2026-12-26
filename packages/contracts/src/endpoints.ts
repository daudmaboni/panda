import type { Permission } from '@ride/domain';
import { z, type ZodType } from 'zod';
import * as a from './admin';
import * as s from './schemas';

export type Audience = 'public' | 'any' | 'rider' | 'driver' | 'party' | 'admin';

export interface Endpoint<P extends ZodType = ZodType, Q extends ZodType = ZodType, B extends ZodType = ZodType, R extends ZodType = ZodType> {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT';
  path: string;
  summary: string;
  /** party = rider or driver; any = any signed-in account */
  audience: Audience;
  permission?: Permission;
  /** Requires an Idempotency-Key header and replays the first answer. */
  idempotent?: boolean;
  params: P;
  query: Q;
  body: B;
  response: R;
}

const none = z.object({});
const idParam = z.object({ id: s.uuid });

type Extra<P extends ZodType, Q extends ZodType, B extends ZodType> = { permission?: Permission; idempotent?: boolean; params?: P; query?: Q; body?: B };
function ep<R extends ZodType, P extends ZodType = typeof none, Q extends ZodType = typeof none, B extends ZodType = typeof none>(
  method: Endpoint['method'], path: string, audience: Audience, summary: string, response: R, x: Extra<P, Q, B> = {},
): Endpoint<P, Q, B, R> {
  return {
    method, path: `/v1${path}`, audience, summary, response, permission: x.permission, idempotent: x.idempotent,
    params: (x.params ?? none) as P, query: (x.query ?? none) as Q, body: (x.body ?? none) as B,
  };
}

export const endpoints = {
  meta: ep('GET', '/meta', 'public', 'Brand, mode and active zones', s.metaSchema),
  otpRequest: ep('POST', '/auth/otp/request', 'public', 'Send a login code', s.otpChallenge, { body: s.otpRequest }),
  otpVerify: ep('POST', '/auth/otp/verify', 'public', 'Exchange a code for a session cookie. Admins also need a TOTP code', s.meSchema, { body: s.otpVerify }),
  personalLogin: ep('POST', '/auth/personal', 'public', 'Private trial only: sign in with a code received in person', s.meSchema, { body: s.personalLogin }),
  logout: ep('POST', '/auth/logout', 'any', 'End this session', s.ok),
  me: ep('GET', '/me', 'any', 'Signed-in account', s.meSchema),
  updateMe: ep('PATCH', '/me', 'any', 'Set the display name', s.meSchema, { body: s.meUpdate }),
  places: ep('GET', '/places', 'any', 'Search known places and their local names', z.object({ items: z.array(s.placeSchema) }), { query: s.placesQuery }),
  zoneMap: ep('GET', '/zones/:slug/map', 'any', 'Base map for a zone', s.zoneMapSchema, { params: z.object({ slug: z.string().max(60) }) }),
  sharedTrip: ep('GET', '/share/:token', 'public', 'Limited view of a trip through an expiring link', s.sharedTrip, { params: z.object({ token: z.string().max(100) }) }),

  createQuote: ep('POST', '/quotes', 'rider', 'Price a trip', s.quoteSchema, { body: s.quoteRequest }),
  createRide: ep('POST', '/rides', 'rider', 'Turn a quote into a ride request', s.rideSchema, { body: s.rideRequest, idempotent: true }),
  activeRide: ep('GET', '/rides/active', 'rider', 'The ride in progress, for recovery after a reload', s.activeRideSchema),
  listRides: ep('GET', '/rides', 'rider', 'Ride history', s.rideList, { query: s.cursorQuery }),
  getRide: ep('GET', '/rides/:id', 'party', 'Ride snapshot for its rider or driver', s.rideSchema, { params: idParam }),
  cancelRide: ep('POST', '/rides/:id/cancel', 'party', 'Cancel before the trip starts, free of charge', s.rideSchema, { params: idParam, body: s.cancelBody, idempotent: true }),
  rateRide: ep('POST', '/rides/:id/rating', 'party', 'Rate the other party once', s.rideSchema, { params: idParam, body: s.ratingBody, idempotent: true }),
  sendMessage: ep('POST', '/rides/:id/messages', 'party', 'Message the other party without sharing phone numbers', s.rideSchema, { params: idParam, body: s.messageBody, idempotent: true }),
  shareRide: ep('POST', '/rides/:id/share', 'rider', 'Create an expiring share link', s.shareResult, { params: idParam }),
  revokeShare: ep('POST', '/rides/:id/share/revoke', 'rider', 'Stop sharing', s.ok, { params: idParam }),
  getReceipt: ep('GET', '/receipts/:id', 'rider', 'Receipt with live payment status', s.receiptSchema, { params: idParam }),
  createCase: ep('POST', '/cases', 'party', 'Report an incident or complaint', s.caseView, { body: s.caseBody, idempotent: true }),
  myCases: ep('GET', '/cases', 'party', 'My reports', z.object({ items: z.array(s.caseView) })),

  driverState: ep('GET', '/driver/state', 'driver', 'Everything the driver screen needs', s.driverState),
  driverApply: ep('POST', '/driver/application', 'driver', 'Submit or correct a driver and vehicle application', s.driverState, { body: s.driverApplication, idempotent: true }),
  submitDocument: ep('POST', '/driver/documents', 'driver', 'Submit a synthetic document (demo only; there is no upload)', s.driverState, { body: s.documentSubmission, idempotent: true }),
  setAvailability: ep('POST', '/driver/availability', 'driver', 'Go online or offline', s.driverState, { body: s.availabilityBody, idempotent: true }),
  sendPositions: ep('POST', '/driver/positions', 'driver', 'Send one or more GPS points; older points never replace newer ones', s.positionResult, { body: s.positionBatch }),
  driverReport: ep('GET', '/driver/report', 'driver', 'Daily statement', s.driverReport, { query: s.dayQuery }),
  acceptOffer: ep('POST', '/offers/:id/accept', 'driver', 'Accept; exactly one driver wins', s.rideSchema, { params: idParam, idempotent: true }),
  declineOffer: ep('POST', '/offers/:id/decline', 'driver', 'Decline without penalty', s.ok, { params: idParam, body: z.object({ reason: z.string().trim().max(100).optional() }), idempotent: true }),
  arrive: ep('POST', '/rides/:id/arrive', 'driver', 'Arrived near the pickup point', s.rideSchema, { params: idParam, body: s.arriveBody, idempotent: true }),
  start: ep('POST', '/rides/:id/start', 'driver', 'Start with the rider PIN', s.rideSchema, { params: idParam, body: s.startBody, idempotent: true }),
  complete: ep('POST', '/rides/:id/complete', 'driver', 'Finish; the server measures the trip and sets the fare', s.rideSchema, { params: idParam, body: s.completeBody, idempotent: true }),
  cashConfirm: ep('POST', '/rides/:id/cash-confirm', 'driver', 'Confirm the cash received; a different amount opens a dispute', s.rideSchema, { params: idParam, body: s.cashConfirmBody, idempotent: true }),

  adminMetrics: ep('GET', '/admin/metrics', 'admin', 'Figures for a Tanzanian day', a.metricsSchema, { permission: 'metrics.read', query: s.dayQuery }),
  adminPeople: ep('GET', '/admin/people', 'admin', 'Private trial only: who may take part', z.object({ items: z.array(a.trialPerson) }), { permission: 'people.manage' }),
  adminInvite: ep('POST', '/admin/people', 'admin', 'Private trial only: add a person and get their code, which is shown once', a.personalCode, { permission: 'people.manage', body: a.trialInvite }),
  adminNewCode: ep('POST', '/admin/people/:id/code', 'admin', 'Private trial only: a new code; the old one and its sessions stop working', a.personalCode, { permission: 'people.manage', params: idParam }),
  adminRemovePerson: ep('POST', '/admin/people/:id/remove', 'admin', 'Private trial only: close access at once', s.ok, { permission: 'people.manage', params: idParam }),
  adminDrivers: ep('GET', '/admin/drivers', 'admin', 'Drivers, vehicles and documents', z.object({ items: z.array(a.adminDriver) }), { permission: 'drivers.read', query: z.object({ status: z.string().max(20).optional() }) }),
  adminReview: ep('POST', '/admin/reviews', 'admin', 'Approve, reject or suspend with a reason', s.ok, { permission: 'drivers.review', body: a.reviewBody, idempotent: true }),
  adminVehicleCheck: ep('POST', '/admin/vehicles/:id/check', 'admin', 'Run the vehicle check again', z.object({ status: z.string(), reason: z.string().nullable() }), { permission: 'drivers.review', params: idParam }),
  adminDocumentLink: ep('POST', '/admin/documents/:id/link', 'admin', 'Short-lived document link; the view is logged', z.object({ url: z.string(), expiresInSeconds: z.int() }), { permission: 'drivers.review', params: idParam }),
  adminShiftPlans: ep('GET', '/admin/shift-plans', 'admin', 'Upcoming roster', z.object({ items: z.array(a.shiftPlanView) }), { permission: 'drivers.read' }),
  adminCreateShiftPlan: ep('POST', '/admin/shift-plans', 'admin', 'Add a roster entry; overlaps are refused', a.shiftPlanView, { permission: 'shifts.write', body: a.shiftPlanBody, idempotent: true }),
  adminRides: ep('GET', '/admin/rides', 'admin', 'Find rides', z.object({ items: z.array(a.adminRideRow), nextCursor: z.string().nullable() }), { permission: 'rides.read', query: a.adminRideQuery }),
  adminRide: ep('GET', '/admin/rides/:id', 'admin', 'Ride with its full timeline; the view is logged', a.adminRide, { permission: 'rides.read', params: idParam }),
  adminOverride: ep('POST', '/admin/rides/:id/override', 'admin', 'Intervene with a recorded reason', s.ok, { permission: 'rides.intervene', params: idParam, body: a.overrideBody, idempotent: true }),
  adminFinance: ep('GET', '/admin/finance', 'admin', 'Payments, debts and trial balance', a.financeSummary, { permission: 'finance.read', query: s.dayQuery }),
  adminDecideFare: ep('POST', '/admin/rides/:id/fare', 'admin', 'Decide a fare that could not be measured; never above the quote', s.ok, { permission: 'finance.write', params: idParam, body: a.fareDecisionBody, idempotent: true }),
  adminResolvePayment: ep('POST', '/admin/rides/:id/payment/resolve', 'admin', 'Confirm a pending or disputed payment after checking it', s.ok, { permission: 'finance.write', params: idParam, body: a.paymentResolveBody, idempotent: true }),
  adminSettle: ep('POST', '/admin/settlements', 'admin', 'Record commission received or a payout made', s.ok, { permission: 'finance.write', body: a.settlementBody, idempotent: true }),
  adminAdjust: ep('POST', '/admin/adjustments', 'admin', 'Propose a refund', s.ok, { permission: 'finance.write', body: a.adjustmentBody, idempotent: true }),
  adminDecideAdjustment: ep('POST', '/admin/adjustments/:id/decision', 'admin', 'Second person approves or rejects a refund', s.ok, { permission: 'finance.approve', params: idParam, body: a.decisionBody, idempotent: true }),
  adminFares: ep('GET', '/admin/fares', 'admin', 'Fare rule versions', z.object({ items: z.array(a.fareRuleView) }), { permission: 'fares.read' }),
  adminProposeFare: ep('POST', '/admin/fares', 'admin', 'Propose a new fare version within the caps', a.fareRuleView, { permission: 'fares.propose', body: a.fareProposal, idempotent: true }),
  adminDecideFareRule: ep('POST', '/admin/fares/:id/decision', 'admin', 'Second person approves or rejects a fare version', s.ok, { permission: 'fares.approve', params: idParam, body: a.decisionBody, idempotent: true }),
  adminZones: ep('GET', '/admin/zones', 'admin', 'Zones and dispatch settings', z.object({ items: z.array(a.zoneView) }), { permission: 'fares.read' }),
  adminUpdateZone: ep('PUT', '/admin/zones/:slug', 'admin', 'Change boundary or dispatch settings', s.ok, { permission: 'zones.write', params: z.object({ slug: z.string().max(60) }), body: a.zoneUpdate, idempotent: true }),
  adminCases: ep('GET', '/admin/cases', 'admin', 'Incidents and complaints', z.object({ items: z.array(a.adminCase) }), { permission: 'cases.handle', query: z.object({ status: z.enum(['OPEN', 'ACKNOWLEDGED', 'CLOSED']).optional() }) }),
  adminCaseAction: ep('POST', '/admin/cases/:id', 'admin', 'Acknowledge, note or close a case', s.ok, { permission: 'cases.handle', params: idParam, body: a.caseAction, idempotent: true }),
  adminAudit: ep('GET', '/admin/audit', 'admin', 'Audit log', z.object({ items: z.array(a.auditRow), nextCursor: z.string().nullable() }), { permission: 'audit.read', query: z.object({ cursor: z.string().max(40).optional(), subject: z.string().max(60).optional() }) }),
  adminReconciliation: ep('GET', '/admin/regulator', 'admin', 'Completed trips against regulator reports', a.reconciliation, { permission: 'regulator.read', query: s.dayQuery }),
};
export type Endpoints = typeof endpoints;
