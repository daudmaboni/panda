import { calculateFare, ratesOutsideCaps, type FareCaps } from '@ride/domain';
import { all, one, type Db, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { ADMIN_ROOM, audit, emit, notify } from '../core/records';
import { dayRange } from '../modules/day';
import { applyRefund, lockPayment, markPaid, openPayment, settleDriver } from '../modules/payments';
import { boundaryPoints } from '../modules/places';
import { ratesOf } from '../modules/quotes';
import { addEvent, lockRide, type Actor } from '../modules/ride-core';

const SAMPLE_TRIPS = [[1000, 180], [4000, 720], [8000, 1440]] as const;

const ruleView = (r: Row) => ({
  id: r.id, zone: r.zone_slug, vehicleClass: r.class, version: r.version, minFareTzs: r.min_fare_tzs, baseTzs: r.base_tzs, perKmTzs: r.per_km_tzs, perMinTzs: r.per_min_tzs, shortTripMetres: r.short_trip_m,
  commissionBps: r.commission_bps, levyBps: r.levy_bps, status: r.status, inForce: r.in_force ?? false, validFrom: r.valid_from.toISOString(), reason: r.reason, proposedBy: r.proposer ?? null, decidedBy: r.decider ?? null,
  examples: SAMPLE_TRIPS.map(([metres, seconds]) => ({ metres, seconds, totalTzs: calculateFare(ratesOf(r), metres, seconds).totalTzs })),
});

async function financeFor(db: Db, date: string | undefined) {
  const { day, from, to } = dayRange(date);
  const t = (await one(db, `
    SELECT coalesce(sum(r.final_fare_tzs), 0)::bigint AS gross,
           coalesce(sum(p.amount_tzs) FILTER (WHERE p.status = 'PAID' AND p.method = 'CASH'), 0)::bigint AS cash, coalesce(sum(p.amount_tzs) FILTER (WHERE p.status = 'PAID' AND p.method = 'MOBILE'), 0)::bigint AS mobile,
           coalesce(sum(p.amount_tzs) FILTER (WHERE p.status = 'PENDING'), 0)::bigint AS pending
      FROM rides r JOIN payments p ON p.ride_id = r.id WHERE r.completed_at >= $1 AND r.completed_at < $2`, [from, to]))!;
  const l = (await one(db, `
    SELECT coalesce(sum(credit - debit) FILTER (WHERE account = 'COMMISSION_REVENUE'), 0)::bigint AS commission, coalesce(sum(credit - debit) FILTER (WHERE account = 'LEVY_PAYABLE'), 0)::bigint AS levy
      FROM ledger_entries e JOIN ledger_transactions x ON x.id = e.transaction_id WHERE x.created_at >= $1 AND x.created_at < $2`, [from, to]))!;
  const refunds = (await one(db, `SELECT coalesce(sum(amount_tzs), 0)::bigint AS n FROM adjustments WHERE status = 'APPROVED' AND decided_at >= $1 AND decided_at < $2`, [from, to]))!.n;
  return { day, from, to, t, l, refunds };
}

export const financeHandlers = {
  async adminFinance(c) {
    const { day, t, l, refunds } = await financeFor(c.db, c.query.date);
    const trial = await all(c.db, 'SELECT account, sum(debit)::bigint AS debit, sum(credit)::bigint AS credit FROM ledger_entries GROUP BY account ORDER BY account');
    const drivers = await all(c.db, `
      SELECT e.driver_id, u.name, coalesce(sum(debit - credit) FILTER (WHERE account = 'DRIVER_COMMISSION_RECEIVABLE'), 0)::bigint AS debt, coalesce(sum(credit - debit) FILTER (WHERE account = 'DRIVER_PAYABLE'), 0)::bigint AS payable
        FROM ledger_entries e JOIN users u ON u.id = e.driver_id GROUP BY e.driver_id, u.name ORDER BY debt DESC, payable DESC`);
    const attention = await all(c.db, `
      SELECT r.id, r.code, r.fare_status, p.status, p.amount_tzs, p.method, p.review_reason, q.amount_tzs AS estimated FROM payments p JOIN rides r ON r.id = p.ride_id JOIN quotes q ON q.id = r.quote_id
       WHERE p.status = 'DISPUTED' OR p.review_reason IS NOT NULL ORDER BY r.completed_at LIMIT 100`);
    const adjustments = await all(c.db, `
      SELECT a.*, r.code, u.name FROM adjustments a JOIN rides r ON r.id = a.ride_id JOIN users u ON u.id = a.requested_by ORDER BY (a.status = 'PROPOSED') DESC, a.created_at DESC LIMIT 50`);
    const sum = (k: 'debit' | 'credit') => trial.reduce((s, x) => s + x[k], 0);
    return {
      date: day,
      totals: {
        grossTzs: t.gross, cashTzs: t.cash, mobileTzs: t.mobile, commissionTzs: l.commission, levyTzs: l.levy, pendingTzs: t.pending, refundsTzs: refunds,
        disputed: attention.filter((x) => x.status === 'DISPUTED').length, underReview: attention.filter((x) => x.status !== 'DISPUTED').length,
      },
      trialBalance: trial as { account: string; debit: number; credit: number }[], balanced: sum('debit') === sum('credit'),
      drivers: drivers.map((d) => ({ driverId: d.driver_id, name: d.name, commissionDebtTzs: d.debt, payableTzs: d.payable })),
      attention: attention.map((x) => ({ rideId: x.id, code: x.code, status: x.status, fareStatus: x.fare_status, amountTzs: x.amount_tzs, estimatedTzs: x.estimated, method: x.method, reviewReason: x.review_reason })),
      adjustments: adjustments.map((a) => ({ id: a.id, rideId: a.ride_id, code: a.code, amountTzs: a.amount_tzs, reason: a.reason, status: a.status, requestedBy: a.name, createdAt: a.created_at.toISOString() })),
    };
  },

  async adminDecideFare(c) {
    const ride = await lockRide(c.db, c.params.id);
    if (ride.state !== 'COMPLETED' || ride.fare_status !== 'REVIEW') throw new AppError('PAYMENT_NOT_PAYABLE');
    const q = must(await one(c.db, 'SELECT amount_tzs FROM quotes WHERE id = $1', [ride.quote_id]));
    if (c.body.amountTzs > q.amount_tzs) throw new AppError('AMOUNT_EXCEEDS_BALANCE', { message: `Nauli haiwezi kuzidi makadirio aliyokubali abiria (TSh ${q.amount_tzs}).` });
    const updated = (await one(c.db, `UPDATE rides SET final_fare_tzs = $2, fare_status = 'FINAL', fare_basis = 'DECISION', version = version + 1 WHERE id = $1 RETURNING *`, [ride.id, c.body.amountTzs]))!;
    const actor: Actor = { role: 'OPS', id: c.session.userId };
    await addEvent(c.db, updated, 'fare.decided', actor, { amountTzs: c.body.amountTzs, reason: c.body.reason });
    await openPayment(c.db, updated);
    // Nothing is left to collect when the decision is that the rider owes nothing.
    if (c.body.amountTzs === 0) await markPaid(c.db, updated, actor);
    await audit(c, { action: 'fare.decided', subjectType: 'ride', subjectId: ride.id, reason: c.body.reason, before: { fareStatus: 'REVIEW' }, after: { amountTzs: c.body.amountTzs } });
    await notify(c.db, ride.rider_id, 'Nauli imethibitishwa', `Nauli ya safari ${ride.code} ni TSh ${c.body.amountTzs}.`);
    return { ok: true };
  },

  async adminResolvePayment(c) {
    const ride = await lockRide(c.db, c.params.id);
    const p = await lockPayment(c.db, ride.id);
    if (ride.fare_status !== 'FINAL' || (p.status !== 'DISPUTED' && !p.review_reason)) throw new AppError('PAYMENT_NOT_PAYABLE');
    await markPaid(c.db, ride, { role: 'OPS', id: c.session.userId }, { resolved: true });
    await audit(c, { action: 'payment.resolved', subjectType: 'ride', subjectId: ride.id, reason: c.body.reason, before: { status: p.status, reviewReason: p.review_reason }, after: { status: 'PAID' } });
    return { ok: true };
  },

  async adminSettle(c) {
    if (await one(c.db, 'SELECT 1 FROM ledger_transactions WHERE reference = $1', [`${c.body.kind}:${c.body.reference}`])) throw new AppError('DUPLICATE', { message: 'Rejea hii tayari imerekodiwa.' });
    await settleDriver(c.db, { ...c.body, by: c.session.userId });
    await audit(c, { action: c.body.kind === 'COMMISSION_PAID' ? 'commission.received' : 'driver.paid_out', subjectType: 'driver', subjectId: c.body.driverId, reason: c.body.reason, after: { amountTzs: c.body.amountTzs, reference: c.body.reference } });
    return { ok: true };
  },

  async adminAdjust(c) {
    const ride = await lockRide(c.db, c.body.rideId);
    const p = await lockPayment(c.db, ride.id);
    if (p.status === 'PENDING' || !(await one(c.db, `SELECT 1 FROM ledger_transactions WHERE ride_id = $1 AND kind = 'RIDE_SETTLEMENT'`, [ride.id]))) throw new AppError('PAYMENT_NOT_PAYABLE');
    const used = (await one(c.db, `SELECT coalesce(sum(amount_tzs), 0)::int AS n FROM adjustments WHERE ride_id = $1 AND status <> 'REJECTED'`, [ride.id]))!.n;
    if (used + c.body.amountTzs > ride.final_fare_tzs) throw new AppError('AMOUNT_EXCEEDS_BALANCE');
    const a = (await one(c.db, 'INSERT INTO adjustments (ride_id, amount_tzs, reason, requested_by) VALUES ($1, $2, $3, $4) RETURNING id', [ride.id, c.body.amountTzs, c.body.reason, c.session.userId]))!;
    await audit(c, { action: 'refund.proposed', subjectType: 'ride', subjectId: ride.id, reason: c.body.reason, after: { adjustmentId: a.id, amountTzs: c.body.amountTzs } });
    return { ok: true };
  },

  async adminDecideAdjustment(c) {
    const ref = must(await one(c.db, 'SELECT ride_id FROM adjustments WHERE id = $1', [c.params.id]));
    const ride = await lockRide(c.db, ref.ride_id);
    const a = must(await one(c.db, 'SELECT * FROM adjustments WHERE id = $1 FOR UPDATE', [c.params.id]));
    if (a.status !== 'PROPOSED') throw new AppError('DUPLICATE', { message: 'Uamuzi tayari umetolewa.' });
    if (a.requested_by === c.session.userId) throw new AppError('SECOND_PERSON_REQUIRED');
    if (c.body.approve) await applyRefund(c.db, ride, a, c.session.userId);
    await c.db.query('UPDATE adjustments SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1', [a.id, c.body.approve ? 'APPROVED' : 'REJECTED', c.session.userId]);
    if (c.body.approve) {
      await addEvent(c.db, ride, 'payment.refunded', { role: 'OPS', id: c.session.userId }, { amountTzs: a.amount_tzs });
      await notify(c.db, ride.rider_id, 'Marejesho yameidhinishwa', `TSh ${a.amount_tzs} kwa safari ${ride.code}.`);
    }
    await audit(c, { action: c.body.approve ? 'refund.approved' : 'refund.rejected', subjectType: 'ride', subjectId: ride.id, reason: c.body.reason, after: { adjustmentId: a.id, amountTzs: a.amount_tzs } });
    return { ok: true };
  },

  async adminFares(c) {
    const rows = await all(c.db, `
      SELECT f.*, z.slug AS zone_slug, p.name AS proposer, d.name AS decider,
             f.id = (SELECT g.id FROM fare_rules g WHERE g.zone_id = f.zone_id AND g.class = f.class AND g.status = 'APPROVED' AND g.valid_from <= now() ORDER BY g.valid_from DESC, g.version DESC LIMIT 1) AS in_force
        FROM fare_rules f JOIN zones z ON z.id = f.zone_id JOIN users p ON p.id = f.proposed_by LEFT JOIN users d ON d.id = f.decided_by
       ORDER BY (f.status = 'PROPOSED') DESC, z.is_active DESC, z.name, f.class DESC, f.version DESC LIMIT 100`);
    return { items: rows.map(ruleView) };
  },

  async adminProposeFare(c) {
    const b = c.body;
    const zone = must(await one(c.db, 'SELECT id, slug FROM zones WHERE slug = $1 FOR UPDATE', [b.zone]));
    const caps = must(await one<{ caps: FareCaps }>(c.db, 'SELECT caps FROM fare_caps WHERE zone_id = $1 AND class = $2', [zone.id, b.vehicleClass]), 'NO_FARE_RULE');
    if (Date.parse(b.validFrom) < Date.now() - 3_600_000) throw new AppError('VALIDATION', { details: { fields: { validFrom: 'Tarehe ya kuanza isiwe ya nyuma.' } } });
    const outside = ratesOutsideCaps({ ...b, shortTripMetres: 1000 }, caps.caps);
    if (outside.length) throw new AppError('FARE_OUTSIDE_CAPS', { details: { fields: Object.fromEntries(outside.map((k) => [k, 'Iko nje ya mipaka.'])) } });
    const r = (await one(c.db, `
      INSERT INTO fare_rules (zone_id, class, version, min_fare_tzs, base_tzs, per_km_tzs, per_min_tzs, commission_bps, levy_bps, valid_from, reason, proposed_by)
      SELECT $1, $2, coalesce(max(version), 0) + 1, $3, $4, $5, $6, $7, $8, $9, $10, $11 FROM fare_rules WHERE zone_id = $1 AND class = $2 RETURNING *`,
    [zone.id, b.vehicleClass, b.minFareTzs, b.baseTzs, b.perKmTzs, b.perMinTzs, b.commissionBps, b.levyBps, b.validFrom, b.reason, c.session.userId]))!;
    await audit(c, { action: 'fare.proposed', subjectType: 'fare_rule', subjectId: r.id, reason: b.reason, after: b });
    return ruleView({ ...r, zone_slug: zone.slug, proposer: c.session.name });
  },

  async adminDecideFareRule(c) {
    const r = must(await one(c.db, 'SELECT * FROM fare_rules WHERE id = $1 FOR UPDATE', [c.params.id]));
    if (r.status !== 'PROPOSED') throw new AppError('DUPLICATE', { message: 'Uamuzi tayari umetolewa.' });
    if (r.proposed_by === c.session.userId) throw new AppError('SECOND_PERSON_REQUIRED');
    const status = c.body.approve ? 'APPROVED' : 'REJECTED';
    // A late approval starts now: a price is never applied to the past.
    await c.db.query('UPDATE fare_rules SET status = $2, decided_by = $3, decided_at = now(), valid_from = greatest(valid_from, now()) WHERE id = $1', [r.id, status, c.session.userId]);
    await audit(c, { action: `fare.${status.toLowerCase()}`, subjectType: 'fare_rule', subjectId: r.id, reason: c.body.reason, before: { status: 'PROPOSED' }, after: { status } });
    return { ok: true };
  },

  async adminZones(c) {
    const rows = await all(c.db, `
      SELECT z.*, ST_AsGeoJSON(boundary) AS geo, (SELECT count(*)::int FROM places p WHERE p.zone_id = z.id) AS places, (SELECT count(*)::int FROM drivers d WHERE d.zone_id = z.id) AS drivers FROM zones z ORDER BY is_active DESC, name`);
    return {
      items: rows.map((z) => ({
        slug: z.slug, name: z.name, city: z.city, isActive: z.is_active, searchRadiiM: z.search_radii_m, offerBatch: z.offer_batch, offerTtlS: z.offer_ttl_s, searchTtlS: z.search_ttl_s, gpsStaleS: z.gps_stale_s,
        arriveRadiusM: z.arrive_radius_m, requireShiftPlan: z.require_shift_plan, boundary: boundaryPoints(z.geo), places: z.places, drivers: z.drivers,
      })),
    };
  },

  async adminUpdateZone(c) {
    const { reason, boundary, ...b } = c.body;
    const z = must(await one(c.db, 'SELECT *, ST_AsGeoJSON(boundary) AS geo FROM zones WHERE slug = $1 FOR UPDATE', [c.params.slug]));
    await c.db.query(`
      UPDATE zones SET search_radii_m = $2, offer_batch = $3, offer_ttl_s = $4, search_ttl_s = $5, gps_stale_s = $6, arrive_radius_m = $7, require_shift_plan = $8, is_active = $9, updated_at = now() WHERE id = $1`,
    [z.id, b.searchRadiiM, b.offerBatch, b.offerTtlS, b.searchTtlS, b.gpsStaleS, b.arriveRadiusM, b.requireShiftPlan, b.isActive]);
    if (boundary) {
      const ring = [...boundary, boundary[0]!].map((p) => `${p.lng} ${p.lat}`).join(', ');
      const valid = await one(c.db, 'SELECT ST_IsValid(ST_GeomFromText($1, 4326)) AS ok', [`POLYGON((${ring}))`]);
      if (!valid!.ok) throw new AppError('VALIDATION', { details: { fields: { boundary: 'Mipaka inajikata yenyewe.' } } });
      await c.db.query('UPDATE zones SET boundary = ST_GeogFromText($2) WHERE id = $1', [z.id, `SRID=4326;POLYGON((${ring}))`]);
    }
    await audit(c, {
      action: 'zone.updated', subjectType: 'zone', subjectId: z.slug, reason, after: { ...b, ...(boundary ? { boundary } : {}) },
      before: { searchRadiiM: z.search_radii_m, offerBatch: z.offer_batch, offerTtlS: z.offer_ttl_s, searchTtlS: z.search_ttl_s, gpsStaleS: z.gps_stale_s, arriveRadiusM: z.arrive_radius_m, requireShiftPlan: z.require_shift_plan, isActive: z.is_active, ...(boundary ? { boundary: boundaryPoints(z.geo) } : {}) },
    });
    await emit(c.db, 'driver.updated', [ADMIN_ROOM]);
    return { ok: true };
  },
} satisfies Partial<Handlers>;

/** Names and phone numbers are left out: accounting needs the trip, not the rider. */
export async function financeCsv(db: Db, date: string | undefined) {
  const { day, from, to } = dayRange(date);
  const rows = await all(db, `
    SELECT r.code, to_char(r.completed_at AT TIME ZONE 'Africa/Dar_es_Salaam', 'YYYY-MM-DD HH24:MI') AS completed, q.class, r.final_fare_tzs, p.method, p.status,
           left(r.driver_id::text, 8) AS driver_ref, coalesce((SELECT sum(e.credit - e.debit) FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id WHERE t.ride_id = r.id AND e.account = 'COMMISSION_REVENUE'), 0) AS commission,
           coalesce((SELECT sum(amount_tzs) FROM adjustments a WHERE a.ride_id = r.id AND a.status = 'APPROVED'), 0) AS refunds
      FROM rides r JOIN quotes q ON q.id = r.quote_id JOIN payments p ON p.ride_id = r.id WHERE r.completed_at >= $1 AND r.completed_at < $2 ORDER BY r.completed_at`, [from, to]);
  const head = ['code', 'completed_eat', 'class', 'fare_tzs', 'method', 'payment_status', 'driver_ref', 'commission_tzs', 'refunds_tzs'];
  const body = rows.map((r) => [r.code, r.completed, r.class, r.final_fare_tzs ?? '', r.method, r.status, r.driver_ref, r.commission, r.refunds].join(','));
  return { day, csv: [head.join(','), ...body].join('\r\n') + '\r\n' };
}
