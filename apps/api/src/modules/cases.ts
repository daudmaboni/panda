import { all, one, type Db, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { ADMIN_ROOM, emit } from '../core/records';
import { addEvent, isoOrNull, lockRide } from './ride-core';

const SEVERITY: Record<string, string> = { EMERGENCY: 'CRITICAL', PLATE_MISMATCH: 'HIGH', SAFETY: 'HIGH' };

interface NewCase { rideId: string | null; reporterId: string | null; category: string; description: string }
export async function openCase(db: Db, n: NewCase): Promise<Row> {
  const row = (await one(db, 'INSERT INTO cases (ride_id, reporter_id, category, severity, description) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [n.rideId, n.reporterId, n.category, SEVERITY[n.category] ?? 'NORMAL', n.description]))!;
  await emit(db, 'case.created', [ADMIN_ROOM], n.rideId ? { rideId: n.rideId } : {});
  return row;
}

/** A vehicle whose plate does not match gets no new work until a reviewer has looked at it. */
export async function holdVehicle(db: Db, ride: Row) {
  await db.query(`UPDATE vehicles SET status = 'SUSPENDED', status_reason = 'Namba ya chombo inachunguzwa' WHERE id = $1 AND status = 'APPROVED'`, [ride.vehicle_id]);
}

const view = (x: Row) => ({
  id: x.id, rideId: x.ride_id, category: x.category, status: x.status, description: x.description, resolution: x.resolution,
  createdAt: x.created_at.toISOString(), acknowledgedAt: isoOrNull(x.acknowledged_at),
});

export const caseHandlers = {
  async createCase(c) {
    const { category, rideId } = c.body;
    const me = c.session.userId;
    const role = c.session.app === 'rider' ? 'RIDER' as const : 'DRIVER' as const;
    if (!rideId) return view(await openCase(c.db, { rideId: null, reporterId: me, category, description: c.body.description }));
    const ride = await lockRide(c.db, rideId);
    if ((role === 'RIDER' ? ride.rider_id : ride.driver_id) !== me) throw new AppError('NOT_FOUND');
    const row = await openCase(c.db, { rideId, reporterId: me, category, description: c.body.description });
    await addEvent(c.db, ride, 'case.opened', { role, id: me }, { category });
    if (category === 'PLATE_MISMATCH' && role === 'RIDER' && ride.vehicle_id) await holdVehicle(c.db, ride);
    if (category === 'PAYMENT') {
      const p = await one(c.db, `UPDATE payments SET status = 'DISPUTED', review_reason = 'PARTY_DISPUTE' WHERE ride_id = $1 AND status <> 'DISPUTED' RETURNING id`, [rideId]);
      if (p) await addEvent(c.db, ride, 'payment.disputed', { role, id: me }, { reason: 'PARTY_DISPUTE' });
    }
    return view(row);
  },

  async myCases(c) {
    return { items: (await all(c.db, 'SELECT * FROM cases WHERE reporter_id = $1 ORDER BY created_at DESC LIMIT 50', [c.session.userId])).map(view) };
  },
} satisfies Partial<Handlers>;

export const lockCase = async (db: Db, id: string) => must(await one(db, 'SELECT * FROM cases WHERE id = $1 FOR UPDATE', [id]));
