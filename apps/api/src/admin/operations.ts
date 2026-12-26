import { maskPhone, splitFare } from '@ride/domain';
import { all, one, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { ADMIN_ROOM, audit, driverRoom, emit, notify, riderRoom } from '../core/records';
import { lockCase } from '../modules/cases';
import { dayRange } from '../modules/day';
import { closeOffers } from '../modules/dispatch';
import { POINT } from '../modules/places';
import { addEvent, isoOrNull, lockRide, transition, type Actor } from '../modules/ride-core';
import { completeRide, decodeCursor, encodeCursor } from '../modules/rides';

const RIDE_ROW = `
  SELECT r.*, q.class, q.from_label, q.to_label, q.seats, q.metres, q.seconds, q.path, q.amount_tzs, q.rule_snapshot, u.name AS driver_name, v.plate, p.status AS pay_status,
         p.amount_tzs AS pay_amount, p.review_reason, p.paid_at, rider.name AS rider_name, rider.phone_e164,
         CASE WHEN r.state NOT IN ('ACCEPTED', 'ARRIVED', 'IN_PROGRESS') THEN NULL
              WHEN dp.recorded_at IS NULL THEN 'NONE'
              WHEN dp.recorded_at > now() - make_interval(secs => z.gps_stale_s) THEN 'FRESH' ELSE 'STALE' END AS gps
    FROM rides r JOIN quotes q ON q.id = r.quote_id JOIN zones z ON z.id = r.zone_id JOIN users rider ON rider.id = r.rider_id
    LEFT JOIN users u ON u.id = r.driver_id LEFT JOIN vehicles v ON v.id = r.vehicle_id LEFT JOIN payments p ON p.ride_id = r.id
    LEFT JOIN driver_positions dp ON dp.driver_id = r.driver_id`;

const rowView = (r: Row) => ({
  id: r.id, code: r.code, state: r.state, vehicleClass: r.class, fromLabel: r.from_label, toLabel: r.to_label, driverName: r.driver_name, plate: r.plate,
  fareTzs: r.final_fare_tzs ?? (r.fare_status === 'ESTIMATE' ? r.amount_tzs : null), fareStatus: r.fare_status, paymentStatus: r.pay_status, requestedAt: r.requested_at.toISOString(), closeReason: r.close_reason, gps: r.gps,
});

export const operationsHandlers = {
  async adminMetrics(c) {
    const { day, from, to } = dayRange(c.query.date);
    const range = [from, to];
    const m = (await one(c.db, `
      SELECT count(*)::int AS requests, count(*) FILTER (WHERE state IN ('SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'))::int AS pending,
             count(*) FILTER (WHERE state = 'COMPLETED')::int AS completed, count(*) FILTER (WHERE state = 'CANCELLED')::int AS cancelled, count(*) FILTER (WHERE state = 'NO_DRIVER')::int AS no_driver,
             count(arrived_at)::int AS samples,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM arrived_at - accepted_at)) AS median,
             percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM arrived_at - accepted_at)) AS p90
        FROM rides WHERE requested_at >= $1 AND requested_at < $2`, range))!;
    const live = (await one(c.db, `
      SELECT count(*)::int AS online, count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = s.driver_id AND r.state IN ('ACCEPTED', 'ARRIVED', 'IN_PROGRESS')))::int AS free,
             (SELECT count(*)::int FROM cases WHERE status <> 'CLOSED') AS open_cases, (SELECT count(*)::int FROM cases WHERE status <> 'CLOSED' AND severity = 'CRITICAL') AS critical
        FROM shifts s WHERE offline_at IS NULL`))!;
    const byClass = await all(c.db, `
      SELECT q.class, count(*)::int AS trips, coalesce(sum(r.final_fare_tzs), 0)::int AS gross,
             coalesce(sum(floor((2 * r.final_fare_tzs * (q.rule_snapshot->>'commission_bps')::bigint + 10000)::numeric / 20000)), 0)::int AS commission,
             coalesce(sum(r.final_fare_tzs) FILTER (WHERE p.status = 'PAID'), 0)::int AS paid
        FROM rides r JOIN quotes q ON q.id = r.quote_id LEFT JOIN payments p ON p.ride_id = r.id
       WHERE r.state = 'COMPLETED' AND r.requested_at >= $1 AND r.requested_at < $2 GROUP BY q.class ORDER BY q.class DESC`, range);
    const hourly = await all(c.db, `
      SELECT h AS hour, count(r.id)::int AS requests, count(r.id) FILTER (WHERE r.state = 'COMPLETED')::int AS completed
        FROM generate_series(0, 23) h LEFT JOIN rides r ON r.requested_at >= $1::timestamptz + make_interval(hours => h) AND r.requested_at < $1::timestamptz + make_interval(hours => h + 1)
       GROUP BY h ORDER BY h`, [from]);
    const decided = m.requests - m.pending;
    return {
      date: day, requests: m.requests, pending: m.pending, completed: m.completed, cancelled: m.cancelled, noDriver: m.no_driver, completionRate: decided ? m.completed / decided : null,
      arrival: { samples: m.samples, medianSeconds: m.median === null ? null : Math.round(m.median), p90Seconds: m.p90 === null ? null : Math.round(m.p90) },
      driversOnline: live.online, driversFree: live.free, openCases: live.open_cases, criticalCases: live.critical,
      byClass: byClass.map((x) => ({ vehicleClass: x.class, trips: x.trips, grossTzs: x.gross, commissionTzs: x.commission, driverTzs: x.gross - x.commission, paidTzs: x.paid })),
      hourly: hourly as { hour: number; requests: number; completed: number }[],
    };
  },

  async adminRides(c) {
    const { q, date, state, review, limit } = c.query;
    const [at, id] = decodeCursor(c.query.cursor);
    const range = date ? dayRange(date) : null;
    const rows = await all(c.db, `${RIDE_ROW}
       WHERE ($1::text IS NULL OR upper(r.code) LIKE '%' || upper($1) || '%' OR r.id::text = lower($1) OR v.plate = upper($1))
         AND ($2::timestamptz IS NULL OR (r.requested_at >= $2 AND r.requested_at < $3)) AND ($4::text IS NULL OR r.state = $4)
         AND (NOT $5 OR r.fare_status = 'REVIEW' OR p.review_reason IS NOT NULL)
         AND ($6::timestamptz IS NULL OR (date_trunc('milliseconds', r.requested_at), r.id) < ($6, $7::uuid))
       ORDER BY date_trunc('milliseconds', r.requested_at) DESC, r.id DESC LIMIT $8`, [q?.replace(/[%_\\]/g, '') || null, range?.from ?? null, range?.to ?? null, state ?? null, review ?? false, at, id, limit + 1]);
    const page = rows.slice(0, limit);
    const last = rows.length > page.length ? page.at(-1) : undefined;
    return { items: page.map(rowView), nextCursor: last ? encodeCursor(last.requested_at, last.id) : null };
  },

  async adminRide(c) {
    const r = must(await one(c.db, `${RIDE_ROW} WHERE r.id = $1`, [c.params.id]));
    await audit(c, { action: 'ride.viewed', subjectType: 'ride', subjectId: r.id });
    const args = [r.id];
    const events = await all(c.db, 'SELECT * FROM ride_events WHERE ride_id = $1 ORDER BY seq', args);
    const offers = await all(c.db, 'SELECT o.*, u.name FROM offers o JOIN users u ON u.id = o.driver_id WHERE o.ride_id = $1 ORDER BY o.created_at, o.id', args);
    const log = await all(c.db, `SELECT a.*, u.name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id WHERE a.subject_type = 'ride' AND a.subject_id = $1::text ORDER BY a.id DESC LIMIT 50`, args);
    const ledger = await all(c.db, 'SELECT t.kind, t.created_at, e.account, e.debit, e.credit FROM ledger_transactions t JOIN ledger_entries e ON e.transaction_id = t.id WHERE t.ride_id = $1 ORDER BY e.id', args);
    const track = await all(c.db, `SELECT ${POINT('point', 'at')} FROM position_history WHERE ride_id = $1 AND ($2::timestamptz IS NULL OR recorded_at >= $2) ORDER BY recorded_at LIMIT 2000`, [r.id, r.started_at]);
    const rating = await one(c.db, 'SELECT stars, comment FROM ratings WHERE ride_id = $1 AND author_id = $2', [r.id, r.rider_id]);
    const reported = await one(c.db, 'SELECT 1 FROM regulator_reports WHERE ride_id = $1', args);
    const bps = r.rule_snapshot.commission_bps;
    return {
      ...rowView(r), riderName: r.rider_name, riderPhoneMasked: maskPhone(r.phone_e164), seats: r.seats, path: r.path, track: track.map((t) => t.at), pickupNote: r.pickup_note,
      metres: r.metres, seconds: r.seconds, measuredMetres: r.measured_metres, measuredSeconds: r.measured_seconds, measurement: r.measurement,
      estimatedFareTzs: r.amount_tzs, finalFareTzs: r.final_fare_tzs, commissionTzs: r.final_fare_tzs === null ? null : splitFare(r.final_fare_tzs, bps).commissionTzs, commissionBps: bps, ruleVersion: r.rule_snapshot.version,
      pinLocked: r.pin_locked_at !== null, reviewReason: r.review_reason, rating: rating ? { stars: rating.stars, comment: rating.comment } : null,
      payment: r.pay_status ? { method: r.payment_method, status: r.pay_status, amountTzs: r.pay_amount, underReview: r.review_reason !== null, paidAt: isoOrNull(r.paid_at) } : null,
      events: events.map((e) => ({ seq: e.seq, type: e.type, fromState: e.from_state, toState: e.to_state, actorRole: e.actor_role, data: e.data, at: e.occurred_at.toISOString() })),
      offers: offers.map((o) => ({ driverName: o.name, round: o.round, status: o.status, pickupMetres: o.pickup_metres, at: o.created_at.toISOString() })),
      audit: log.map((a) => ({ action: a.action, actorName: a.name, actorRole: a.actor_role, reason: a.reason, at: a.created_at.toISOString() })),
      ledger: ledger.map((l) => ({ kind: l.kind, account: l.account, debit: l.debit, credit: l.credit, at: l.created_at.toISOString() })),
      reportedToRegulator: !!reported,
    };
  },

  async adminOverride(c) {
    const ride = await lockRide(c.db, c.params.id);
    const actor: Actor = { role: 'OPS', id: c.session.userId };
    const { action, reason } = c.body;
    const now = new Date();
    if (action === 'ARRIVE') await transition(c.db, ride, 'ARRIVED', actor, { arrived_at: now }, { override: true, reason });
    if (action === 'CANCEL') {
      await transition(c.db, ride, 'CANCELLED', actor, { closed_at: now, closed_by: 'OPS', close_reason: 'OPS' }, { reason });
      await closeOffers(c.db, ride.id);
      await notify(c.db, ride.rider_id, 'Safari imeghairiwa', 'Mhudumu ameghairi safari. Hujatozwa.');
    }
    if (action === 'COMPLETE') await completeRide(c.app, c.db, ride, actor, 'SAFETY', reason);
    if (action === 'UNLOCK_PIN') {
      if (!ride.pin_locked_at) throw new AppError('INVALID_TRANSITION');
      await c.db.query('UPDATE rides SET pin_attempts = 0, pin_locked_at = NULL WHERE id = $1', [ride.id]);
      await addEvent(c.db, ride, 'pin.unlocked', actor, { reason });
    }
    await audit(c, { action: `ride.override.${action.toLowerCase()}`, subjectType: 'ride', subjectId: ride.id, reason, before: { state: ride.state } });
    return { ok: true };
  },

  async adminCases(c) {
    const rows = await all(c.db, `
      SELECT c.*, r.code, u.name AS reporter, a.name AS assignee,
             coalesce((SELECT json_agg(json_build_object('body', n.body, 'author', x.name, 'at', n.created_at) ORDER BY n.created_at) FROM case_notes n LEFT JOIN users x ON x.id = n.author_id WHERE n.case_id = c.id), '[]') AS notes
        FROM cases c LEFT JOIN rides r ON r.id = c.ride_id LEFT JOIN users u ON u.id = c.reporter_id LEFT JOIN users a ON a.id = c.assigned_to
       WHERE $1::text IS NULL OR c.status = $1
       ORDER BY (c.status = 'CLOSED'), CASE c.severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END, c.created_at DESC LIMIT 100`, [c.query.status ?? null]);
    return {
      items: rows.map((x) => ({
        id: x.id, rideId: x.ride_id, rideCode: x.code, category: x.category, severity: x.severity, description: x.description, status: x.status, reporterName: x.reporter, assignee: x.assignee,
        createdAt: x.created_at.toISOString(), acknowledgedAt: isoOrNull(x.acknowledged_at), escalatedAt: isoOrNull(x.escalated_at), closedAt: isoOrNull(x.closed_at), resolution: x.resolution, notes: x.notes,
      })),
    };
  },

  async adminCaseAction(c) {
    const x = await lockCase(c.db, c.params.id);
    if (x.status === 'CLOSED') throw new AppError('DUPLICATE', { message: 'Kesi hii tayari imefungwa.' });
    const me = c.session.userId;
    if (c.body.action === 'NOTE') await c.db.query('INSERT INTO case_notes (case_id, author_id, body) VALUES ($1, $2, $3)', [x.id, me, c.body.body]);
    if (c.body.action === 'ACKNOWLEDGE') {
      if (x.status !== 'OPEN') throw new AppError('DUPLICATE', { message: 'Kesi hii tayari imepokelewa.' });
      await c.db.query(`UPDATE cases SET status = 'ACKNOWLEDGED', acknowledged_at = now(), assigned_to = $2 WHERE id = $1`, [x.id, me]);
      const party = x.ride_id ? await one(c.db, 'SELECT rider_id FROM rides WHERE id = $1', [x.ride_id]) : null;
      if (x.reporter_id) await emit(c.db, 'incident.acknowledged', [party?.rider_id === x.reporter_id || !party ? riderRoom(x.reporter_id) : driverRoom(x.reporter_id)], x.ride_id ? { rideId: x.ride_id } : {});
    }
    if (c.body.action === 'CLOSE') {
      await c.db.query(`UPDATE cases SET status = 'CLOSED', closed_at = now(), resolution = $2, assigned_to = coalesce(assigned_to, $3), acknowledged_at = coalesce(acknowledged_at, now()) WHERE id = $1`, [x.id, c.body.resolution, me]);
    }
    await audit(c, { action: `case.${c.body.action.toLowerCase()}`, subjectType: 'case', subjectId: x.id, reason: c.body.action === 'CLOSE' ? c.body.resolution : undefined, before: { status: x.status } });
    await emit(c.db, 'case.created', [ADMIN_ROOM]);
    return { ok: true };
  },

  async adminAudit(c) {
    const before = c.query.cursor && /^\d+$/.test(c.query.cursor) ? c.query.cursor : null;
    const rows = await all(c.db, `
      SELECT a.*, u.name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
       WHERE ($1::bigint IS NULL OR a.id < $1) AND ($2::text IS NULL OR a.subject_id = $2 OR a.action LIKE $2 || '%') ORDER BY a.id DESC LIMIT 51`, [before, c.query.subject || null]);
    const page = rows.slice(0, 50);
    return {
      items: page.map((a) => ({ id: a.id, actorName: a.name, actorRole: a.actor_role, action: a.action, subjectType: a.subject_type, subjectId: a.subject_id, reason: a.reason, before: a.before, after: a.after, at: a.created_at.toISOString() })),
      nextCursor: rows.length > 50 ? String(page.at(-1)!.id) : null,
    };
  },

  async adminReconciliation(c) {
    const { day, from, to } = dayRange(c.query.date);
    const rows = await all(c.db, `
      SELECT r.id, r.code, r.fare_status, rr.ride_id IS NOT NULL AS reported, coalesce(o.attempts, 0) AS attempts, o.last_error
        FROM rides r LEFT JOIN regulator_reports rr ON rr.ride_id = r.id
        LEFT JOIN LATERAL (SELECT attempts, last_error FROM outbox WHERE topic = 'regulator.trip' AND payload->>'rideId' = r.id::text ORDER BY id DESC LIMIT 1) o ON true
       WHERE r.state = 'COMPLETED' AND r.completed_at >= $1 AND r.completed_at < $2 ORDER BY r.completed_at`, [from, to]);
    const missing = rows.filter((r) => !r.reported);
    return {
      date: day, completed: rows.length, reported: rows.length - missing.length, matched: missing.length === 0, sandbox: c.app.config.mode !== 'production',
      missing: missing.map((r) => ({ rideId: r.id, code: r.code, attempts: r.attempts, lastError: r.fare_status === 'REVIEW' ? 'Nauli bado inahakikiwa' : r.last_error })),
    };
  },
} satisfies Partial<Handlers>;
