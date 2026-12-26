import { DRIVER_DOCUMENTS, VEHICLE_DOCUMENTS, maskPhone } from '@ride/domain';
import { all, one, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { ADMIN_ROOM, audit, driverRoom, emit, notify } from '../core/records';
import { openCase } from '../modules/cases';
import { driverDocuments, goOffline, vehicleViewOf, vehiclesOf } from '../modules/driver';

const LINK_SECONDS = 60;

const approvedTypes = (docs: Row[]) => new Set(docs.filter((d) => d.status === 'APPROVED' && new Date(d.expiresAt) > new Date()).map((d) => d.type));
const hasAll = (docs: Row[], types: readonly string[]) => { const have = approvedTypes(docs); return types.every((t) => have.has(t)); };

export const peopleHandlers = {
  async adminDrivers(c) {
    const rows = await all(c.db, `
      SELECT d.*, u.name, u.phone_e164, z.name AS zone_name,
             EXISTS (SELECT 1 FROM shifts s WHERE s.driver_id = d.user_id AND s.offline_at IS NULL) AS online,
             (SELECT round(avg(stars), 1) FROM ratings r WHERE r.subject_id = d.user_id) AS rating,
             (SELECT count(*)::int FROM rides r WHERE r.driver_id = d.user_id AND r.state = 'COMPLETED') AS trips
        FROM drivers d JOIN users u ON u.id = d.user_id LEFT JOIN zones z ON z.id = d.zone_id
       WHERE $1::text IS NULL OR d.status = $1 ORDER BY (d.status = 'PENDING') DESC, u.name NULLS LAST, d.created_at LIMIT 200`, [c.query.status ?? null]);
    const items = [];
    for (const d of rows) {
      items.push({
        id: d.user_id, name: d.name, phoneMasked: maskPhone(d.phone_e164), status: d.status, statusReason: d.status_reason, zone: d.zone_name, licenceNo: d.licence_no,
        online: d.online, rating: d.rating, trips: d.trips, documents: await driverDocuments(c.db, d.user_id),
        vehicles: (await vehiclesOf(c.db, d.user_id)).map((v) => ({ ...vehicleViewOf(v), checkStatus: v.check_status, helmets: v.helmets, ownerConsent: v.owner_consent })),
      });
    }
    return { items };
  },

  async adminReview(c) {
    const { subject, subjectId, decision, reason } = c.body;
    let before: string;
    let drivers: string[];
    if (subject === 'DRIVER') {
      const d = must(await one(c.db, 'SELECT * FROM drivers WHERE user_id = $1 FOR UPDATE', [subjectId]));
      before = d.status; drivers = [subjectId];
      if (decision === 'APPROVED' && (!d.zone_id || !hasAll(await driverDocuments(c.db, subjectId), DRIVER_DOCUMENTS))) throw new AppError('DOCUMENTS_INCOMPLETE');
      await c.db.query(`UPDATE drivers SET status = $2, status_reason = $3, approved_at = CASE WHEN $2 = 'APPROVED' THEN now() ELSE approved_at END WHERE user_id = $1`, [subjectId, decision, decision === 'APPROVED' ? null : reason]);
    } else if (subject === 'VEHICLE') {
      const v = must(await one(c.db, 'SELECT * FROM vehicles WHERE id = $1 FOR UPDATE', [subjectId]));
      before = v.status;
      const links = await all(c.db, 'SELECT driver_id, owner_consent FROM driver_vehicles WHERE vehicle_id = $1', [subjectId]);
      drivers = links.map((l) => l.driver_id);
      if (decision === 'APPROVED') {
        const own = await vehiclesOf(c.db, drivers[0]!);
        if (!hasAll(own.find((x) => x.id === subjectId)?.documents ?? [], VEHICLE_DOCUMENTS)) throw new AppError('DOCUMENTS_INCOMPLETE');
        if (links.some((l) => !l.owner_consent)) throw new AppError('DOCUMENTS_INCOMPLETE', { message: 'Ruhusa ya mwenye chombo haijathibitishwa.' });
        if (v.class === 'BODA' && v.helmets < 2) throw new AppError('DOCUMENTS_INCOMPLETE', { message: 'Boda inahitaji helmeti mbili kabla ya kupitishwa.' });
        const check = await c.app.providers.vehicleChecks.check({ plate: v.plate, vehicleClass: v.class });
        await c.db.query('UPDATE vehicles SET check_status = $2, checked_at = $3 WHERE id = $1', [subjectId, check.status, check.checkedAt]);
        // An unavailable check counts as "not confirmed"; it never approves by default.
        if (check.status !== 'VALID') throw new AppError('VEHICLE_CHECK_FAILED', { commit: true, details: { status: check.status, reason: check.reason } });
      }
      await c.db.query('UPDATE vehicles SET status = $2, status_reason = $3 WHERE id = $1', [subjectId, decision, decision === 'APPROVED' ? null : reason]);
    } else {
      const d = must(await one(c.db, 'SELECT * FROM documents WHERE id = $1 FOR UPDATE', [subjectId]));
      before = d.status;
      if (d.status !== 'PENDING') throw new AppError('DUPLICATE', { message: 'Hati hii tayari imeshaamuliwa.' });
      if (decision === 'APPROVED') {
        if (d.expires_at <= new Date()) throw new AppError('DOCUMENTS_INCOMPLETE', { message: 'Hati hii imeisha muda.' });
        await c.db.query(`UPDATE documents SET status = 'REPLACED' WHERE subject_id = $1 AND type = $2 AND status = 'APPROVED'`, [d.subject_id, d.type]);
      }
      await c.db.query('UPDATE documents SET status = $2 WHERE id = $1', [subjectId, decision]);
      drivers = d.subject_type === 'DRIVER' ? [d.subject_id] : (await all(c.db, 'SELECT driver_id FROM driver_vehicles WHERE vehicle_id = $1', [d.subject_id])).map((x) => x.driver_id);
    }
    await c.db.query('INSERT INTO reviews (subject_type, subject_id, decision, reason, reviewer_id) VALUES ($1, $2, $3, $4, $5)', [subject, subjectId, decision, reason, c.session.userId]);
    await audit(c, { action: `${subject.toLowerCase()}.${decision.toLowerCase()}`, subjectType: subject.toLowerCase(), subjectId, reason, before: { status: before }, after: { status: decision } });

    for (const id of drivers) {
      if (decision !== 'APPROVED' && subject !== 'DOCUMENT') {
        const live = await one(c.db, `SELECT id, code, vehicle_id FROM rides WHERE driver_id = $1 AND state IN ('ACCEPTED', 'ARRIVED', 'IN_PROGRESS')`, [id]);
        // A trip already under way is handed to a person instead of being cut off.
        if (live && (subject === 'DRIVER' || live.vehicle_id === subjectId)) {
          await openCase(c.db, { rideId: live.id, reporterId: c.session.userId, category: 'SAFETY', description: `Dereva au chombo kimesimamishwa wakati wa safari ${live.code}. Fuatilia hadi abiria afike salama.` });
        }
        const shift = await one(c.db, 'SELECT vehicle_id FROM shifts WHERE driver_id = $1 AND offline_at IS NULL', [id]);
        if (shift && (subject === 'DRIVER' || shift.vehicle_id === subjectId)) await goOffline(c.db, id);
      }
      await emit(c.db, 'driver.updated', [driverRoom(id), ADMIN_ROOM]);
      await notify(c.db, id, 'Uhakiki umesasishwa', decision === 'APPROVED' ? 'Imekubaliwa. Fungua app uone hatua inayofuata.' : reason);
    }
    return { ok: true };
  },

  async adminVehicleCheck(c) {
    const v = must(await one(c.db, 'SELECT * FROM vehicles WHERE id = $1 FOR UPDATE', [c.params.id]));
    const check = await c.app.providers.vehicleChecks.check({ plate: v.plate, vehicleClass: v.class });
    await c.db.query('UPDATE vehicles SET check_status = $2, checked_at = $3 WHERE id = $1', [v.id, check.status, check.checkedAt]);
    await audit(c, { action: 'vehicle.checked', subjectType: 'vehicle', subjectId: v.id, before: { status: v.check_status }, after: { status: check.status } });
    return { status: check.status, reason: check.reason ?? null };
  },

  async adminDocumentLink(c) {
    const d = must(await one(c.db, 'SELECT id, private_object_key FROM documents WHERE id = $1', [c.params.id]));
    await audit(c, { action: 'document.viewed', subjectType: 'document', subjectId: d.id });
    return { url: c.app.providers.documents.signUrl(d.private_object_key, LINK_SECONDS), expiresInSeconds: LINK_SECONDS };
  },

  async adminShiftPlans(c) {
    const rows = await all(c.db, 'SELECT s.*, u.name FROM shift_plans s JOIN users u ON u.id = s.driver_id WHERE s.ends_at > now() ORDER BY s.starts_at LIMIT 200');
    return { items: rows.map((s) => ({ id: s.id, driverId: s.driver_id, driverName: s.name, startsAt: s.starts_at.toISOString(), endsAt: s.ends_at.toISOString() })) };
  },

  async adminCreateShiftPlan(c) {
    const d = must(await one(c.db, 'SELECT d.zone_id, u.name FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.user_id = $1 AND d.zone_id IS NOT NULL', [c.body.driverId]));
    try {
      const s = (await one(c.db, 'INSERT INTO shift_plans (driver_id, zone_id, starts_at, ends_at, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *', [c.body.driverId, d.zone_id, c.body.startsAt, c.body.endsAt, c.session.userId]))!;
      await audit(c, { action: 'shift.planned', subjectType: 'driver', subjectId: c.body.driverId, after: c.body });
      return { id: s.id, driverId: s.driver_id, driverName: d.name, startsAt: s.starts_at.toISOString(), endsAt: s.ends_at.toISOString() };
    } catch (err) {
      if ((err as { code?: string }).code === '23P01') throw new AppError('DUPLICATE', { message: 'Dereva huyu ana zamu nyingine inayogongana na muda huu.' });
      throw err;
    }
  },
} satisfies Partial<Handlers>;
