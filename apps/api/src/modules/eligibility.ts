import { DRIVER_DOCUMENTS, TRIAL_DRIVER_DOCUMENTS, TRIAL_VEHICLE_DOCUMENTS, VEHICLE_DOCUMENTS, type LatLng } from '@ride/domain';
import { all, one, type Db, type Row } from '../core/db';
import { MAKE_POINT, POINT } from './places';

export const MAX_DISPATCH_ACCURACY_M = 100;

const validDocuments = (subject: string, types: readonly string[]) => `
  (SELECT count(*) FROM documents x WHERE x.subject_id = ${subject} AND x.status = 'APPROVED' AND x.expires_at > clock_timestamp()
      AND x.type IN (${types.map((t) => `'${t}'`).join(', ')})) = ${types.length}`;

/** Needs the driver's zone as `z`, because a free trial asks for fewer papers. */
const DRIVER_DOCS_OK = `(${validDocuments('d.user_id', DRIVER_DOCUMENTS)} OR (z.free_trial AND ${validDocuments('d.user_id', TRIAL_DRIVER_DOCUMENTS)}))`;
const VEHICLE_DOCS_OK = `(${validDocuments('v.id', VEHICLE_DOCUMENTS)} OR (z.free_trial AND ${validDocuments('v.id', TRIAL_VEHICLE_DOCUMENTS)}))`;

const PLAN_OK = `(NOT z.require_shift_plan OR EXISTS (
    SELECT 1 FROM shift_plans sp WHERE sp.driver_id = d.user_id AND sp.zone_id = z.id AND clock_timestamp() BETWEEN sp.starts_at AND sp.ends_at))`;

interface Search { zone: Row; vehicleClass: string; seats: number; point: LatLng; radius: number; limit: number; excludeRideId?: string }

/** Straight-line distance only narrows the search here; ranking uses road travel time. */
export const findCandidates = (db: Db, s: Search) => all(db, `
  SELECT d.user_id AS driver_id, s.vehicle_id, d.idle_since, ${POINT('p.point', 'at')}, ST_Distance(p.point, ${MAKE_POINT('$1', '$2')}) AS metres
    FROM drivers d
    JOIN users u ON u.id = d.user_id AND u.status = 'ACTIVE'
    JOIN zones z ON z.id = d.zone_id
    JOIN shifts s ON s.driver_id = d.user_id AND s.offline_at IS NULL AND s.zone_id = z.id
    JOIN vehicles v ON v.id = s.vehicle_id AND v.status = 'APPROVED' AND v.class = $4 AND v.seats >= $5
    JOIN driver_positions p ON p.driver_id = d.user_id
   WHERE d.status = 'APPROVED' AND z.id = $3
     AND ST_DWithin(p.point, ${MAKE_POINT('$1', '$2')}, $6)
     AND p.recorded_at > clock_timestamp() - make_interval(secs => z.gps_stale_s) AND p.accuracy_m <= ${MAX_DISPATCH_ACCURACY_M}
     AND ${DRIVER_DOCS_OK} AND ${VEHICLE_DOCS_OK} AND ${PLAN_OK}
     AND NOT EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = d.user_id AND r.state IN ('ACCEPTED', 'ARRIVED', 'IN_PROGRESS'))
     AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.driver_id = d.user_id AND o.status = 'PENDING' AND o.expires_at > clock_timestamp())
     AND ($7::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM offers o WHERE o.driver_id = d.user_id AND o.ride_id = $7))
   ORDER BY metres LIMIT $8`,
[s.point.lng, s.point.lat, s.zone.id, s.vehicleClass, s.seats, s.radius, s.excludeRideId ?? null, s.limit]);

/** What stops this driver from working with this vehicle now, in words the driver can act on. */
export async function driverBlockers(db: Db, driverId: string, vehicleId?: string | null): Promise<string[]> {
  const d = await one(db, `
    SELECT d.status, d.status_reason, d.zone_id, z.is_active, coalesce(${DRIVER_DOCS_OK}, false) AS docs_ok, ${PLAN_OK} AS plan_ok
      FROM drivers d LEFT JOIN zones z ON z.id = d.zone_id WHERE d.user_id = $1`, [driverId]);
  if (!d) return ['Kamilisha maombi ya udereva.'];
  const out: string[] = [];
  if (d.status === 'PENDING') out.push('Akaunti yako inasubiri kuhakikiwa.');
  if (d.status === 'REJECTED') out.push(`Maombi yamekataliwa: ${d.status_reason ?? 'wasiliana na msaada'}`);
  if (d.status === 'SUSPENDED') out.push(`Akaunti imesimamishwa: ${d.status_reason ?? 'wasiliana na msaada'}`);
  if (!d.docs_ok) out.push('Kuna hati ya dereva inayokosekana au iliyoisha muda.');
  if (d.zone_id && !d.is_active) out.push('Eneo lako halina huduma kwa sasa.');
  if (d.zone_id && !d.plan_ok) out.push('Huna zamu iliyopangwa kwa muda huu.');
  if (vehicleId) {
    const v = await one(db, `
      SELECT v.status, v.status_reason, dv.driver_id IS NOT NULL AS linked, coalesce(${VEHICLE_DOCS_OK}, false) AS docs_ok
        FROM vehicles v LEFT JOIN driver_vehicles dv ON dv.vehicle_id = v.id AND dv.driver_id = $2 LEFT JOIN drivers d ON d.user_id = $2 LEFT JOIN zones z ON z.id = d.zone_id WHERE v.id = $1`, [vehicleId, driverId]);
    if (!v?.linked) out.push('Chombo hiki si chako.');
    else {
      if (v.status !== 'APPROVED') out.push(v.status === 'SUSPENDED' ? `Chombo kimesimamishwa: ${v.status_reason ?? 'wasiliana na msaada'}` : 'Chombo bado hakijahakikiwa.');
      if (!v.docs_ok) out.push('Kuna hati ya chombo inayokosekana au iliyoisha muda.');
    }
  }
  return out;
}
