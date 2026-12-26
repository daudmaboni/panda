import { EXPIRY_NOTICE_DAYS, DOCUMENT_LABEL_SW, splitFare, toTzIso, type DocumentType } from '@ride/domain';
import type { AppContext } from './app-context';
import { all, one, transaction, type Db, type Row } from './db';
import { must } from './errors';
import { driverRoom, emit, notify } from './records';
import { driverBlockers } from '../modules/eligibility';
import { dispatchTick } from '../modules/dispatch';
import { goOffline } from '../modules/driver';
import { POINT } from '../modules/places';

const MAX_BACKOFF_S = 300;

export async function tripReport(db: Db, rideId: string) {
  const r = must(await one(db, `
    SELECT r.*, d.licence_no, v.plate, ${POINT('q.from_point', 'from_at')}, ${POINT('coalesce(r.end_point, q.to_point)', 'end_at')}, q.metres, q.rule_snapshot,
           (SELECT stars FROM ratings x WHERE x.ride_id = r.id AND x.author_id = r.rider_id) AS stars
      FROM rides r JOIN quotes q ON q.id = r.quote_id JOIN drivers d ON d.user_id = r.driver_id JOIN vehicles v ON v.id = r.vehicle_id WHERE r.id = $1`, [rideId]));
  return {
    tripId: r.id as string, origin: { longitude: r.from_at.lng, latitude: r.from_at.lat }, destination: { longitude: r.end_at.lng, latitude: r.end_at.lat },
    startedAt: toTzIso(r.started_at), endedAt: toTzIso(r.completed_at), fareTzs: r.final_fare_tzs, driverAmountTzs: splitFare(r.final_fare_tzs, r.rule_snapshot.commission_bps).driverTzs,
    distanceMetres: r.measurement?.reliable ? r.measured_metres : r.metres, rating: r.stars ?? null, driverLicenceNo: r.licence_no ?? '', vehiclePlate: r.plate,
  };
}

async function deliver(app: AppContext, job: Row) {
  const p = job.payload;
  if (job.topic === 'realtime') {
    app.realtime.publish(p.rooms, { eventId: job.event_id, type: p.type, rideId: p.rideId, seq: p.seq, occurredAt: job.created_at.toISOString() });
  } else if (job.topic === 'push') {
    await app.providers.notifications.push({ userId: p.userId, title: p.title, body: p.body, eventId: job.event_id });
  } else if (job.topic === 'payment.initiate') {
    const r = must(await one(app.pool, 'SELECT r.code, p.amount_tzs, u.phone_e164 FROM rides r JOIN payments p ON p.ride_id = r.id JOIN users u ON u.id = r.rider_id WHERE r.id = $1', [p.rideId]));
    const { transactionRef } = await app.providers.payments.initiate({ merchantRef: r.code, amountTzs: r.amount_tzs, phone: r.phone_e164 });
    await app.pool.query('UPDATE payments SET provider_ref = $2 WHERE ride_id = $1', [p.rideId, transactionRef]);
  } else if (job.topic === 'regulator.trip') {
    // The primary key and the provider's trip id both make a repeated delivery harmless.
    if (await one(app.pool, 'SELECT 1 FROM regulator_reports WHERE ride_id = $1', [p.rideId])) return;
    const { ackRef } = await app.providers.regulator.submitTrip(await tripReport(app.pool, p.rideId));
    await app.pool.query('INSERT INTO regulator_reports (ride_id, ack_ref) VALUES ($1, $2) ON CONFLICT DO NOTHING', [p.rideId, ackRef]);
  }
}

/** Delivers at least once, in order of creation, and retries failures with growing pauses. */
export async function drainOutbox(app: AppContext): Promise<number> {
  const client = await app.pool.connect();
  try {
    await client.query('BEGIN');
    const jobs = (await client.query('SELECT * FROM outbox WHERE sent_at IS NULL AND next_at <= now() ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED')).rows as Row[];
    for (const job of jobs) {
      try {
        await deliver(app, job);
        await client.query('UPDATE outbox SET sent_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = $1', [job.id]);
      } catch (err) {
        const wait = Math.min(MAX_BACKOFF_S, 2 ** job.attempts * 2);
        await client.query('UPDATE outbox SET attempts = attempts + 1, next_at = now() + make_interval(secs => $2), last_error = $3 WHERE id = $1', [job.id, wait, String((err as Error).message).slice(0, 300)]);
        app.log('error', 'outbox delivery failed', { topic: job.topic, attempts: job.attempts + 1 });
      }
    }
    await client.query('COMMIT');
    return jobs.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function documentSweep(app: AppContext) {
  await transaction(app.pool, async (db) => {
    const due = await all(db, `
      SELECT DISTINCT ON (d.id) d.id, d.type, d.expires_at, n.days, coalesce(dv.driver_id, CASE WHEN d.subject_type = 'DRIVER' THEN d.subject_id END) AS driver_id
        FROM documents d CROSS JOIN unnest($1::int[]) AS n(days) LEFT JOIN driver_vehicles dv ON d.subject_type = 'VEHICLE' AND dv.vehicle_id = d.subject_id
       WHERE d.status = 'APPROVED' AND d.expires_at > now() AND d.expires_at <= now() + make_interval(days => n.days)
         AND NOT EXISTS (SELECT 1 FROM document_notices x WHERE x.document_id = d.id AND x.days_before <= n.days) ORDER BY d.id, n.days`, [EXPIRY_NOTICE_DAYS]);
    for (const d of due) {
      await db.query('INSERT INTO document_notices (document_id, days_before) VALUES ($1, $2)', [d.id, d.days]);
      if (d.driver_id) await notify(db, d.driver_id, 'Hati inakaribia kuisha', `${DOCUMENT_LABEL_SW[d.type as DocumentType]} inaisha ndani ya siku ${d.days}.`);
    }
    // Anyone who may no longer work goes offline, except during a trip.
    const online = await all(db, `
      SELECT s.driver_id, s.vehicle_id FROM shifts s WHERE s.offline_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = s.driver_id AND r.state IN ('ACCEPTED', 'ARRIVED', 'IN_PROGRESS'))`);
    for (const s of online) {
      if ((await driverBlockers(db, s.driver_id, s.vehicle_id)).length) {
        await goOffline(db, s.driver_id);
        await emit(db, 'driver.updated', [driverRoom(s.driver_id)]);
      }
    }
  });
}

export async function housekeeping(app: AppContext) {
  await app.pool.query('DELETE FROM idempotency_keys WHERE expires_at < now()');
  await app.pool.query(`DELETE FROM otp_challenges WHERE created_at < now() - interval '1 day'`);
  await app.pool.query(`DELETE FROM outbox WHERE sent_at < now() - interval '7 days' AND topic <> 'regulator.trip'`);
  await app.pool.query('DELETE FROM position_history WHERE recorded_at < now() - make_interval(days => $1)', [app.config.positionRetentionDays]);
}

/** Brings in a second person when nobody has answered an emergency in time. */
export async function escalateIncidents(app: AppContext) {
  await transaction(app.pool, async (db) => {
    const late = await all(db, `
      UPDATE cases SET escalated_at = now() WHERE severity = 'CRITICAL' AND status = 'OPEN' AND escalated_at IS NULL AND created_at < now() - make_interval(secs => $1) RETURNING id, ride_id`, [app.config.incidentEscalateS]);
    for (const x of late) {
      await db.query(`INSERT INTO case_notes (case_id, body) VALUES ($1, 'Hakuna aliyepokea kwa wakati. Kesi imepelekwa kwa mhudumu wa pili.')`, [x.id]);
      for (const u of await all(db, `SELECT DISTINCT user_id FROM user_roles WHERE role IN ('OPS', 'DISPATCHER')`)) await notify(db, u.user_id, 'DHARURA haijapokelewa', 'Fungua kesi za dharura sasa.');
      await emit(db, 'case.created', ['admin'], x.ride_id ? { rideId: x.ride_id } : {});
    }
  });
}

export class Worker {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private lastSlow = 0;
  constructor(private app: AppContext) {}

  start() { this.timer = setInterval(() => this.wake(), 1000); this.wake(); }

  /** Safe to call at any time; overlapping calls collapse into one more pass. */
  wake() {
    if (this.stopped) return;
    if (this.running) { this.again = true; return; }
    this.running = this.pass().catch((err) => this.app.log('error', 'worker pass failed', { error: String(err) })).finally(() => {
      this.running = null;
      if (this.again) { this.again = false; this.wake(); }
    });
  }

  private async pass() {
    await dispatchTick(this.app);
    while (await drainOutbox(this.app)) { /* keep going until the queue is empty */ }
    if (Date.now() - this.lastSlow > 30_000) {
      this.lastSlow = Date.now();
      await documentSweep(this.app);
      await escalateIncidents(this.app);
      await housekeeping(this.app);
    }
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }
}
