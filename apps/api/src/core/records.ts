import type { RealtimeEventType } from '@ride/contracts';
import type { Ctx } from './app-context';
import type { Db } from './db';

export const riderRoom = (id: string) => `rider:${id}`;
export const driverRoom = (id: string) => `driver:${id}`;
export const ADMIN_ROOM = 'admin';

/** Queued with the change itself; the worker publishes it only after the transaction commits. */
export async function emit(db: Db, type: RealtimeEventType, rooms: string[], ref: { rideId?: string; seq?: number } = {}) {
  await db.query(`INSERT INTO outbox (topic, payload) VALUES ('realtime', $1)`, [JSON.stringify({ type, rooms, ...ref })]);
}

export async function notify(db: Db, userId: string, title: string, body: string) {
  await db.query(`INSERT INTO outbox (topic, payload) VALUES ('push', $1)`, [JSON.stringify({ userId, title, body })]);
}

interface AuditEntry { action: string; subjectType: string; subjectId?: string; reason?: string; before?: unknown; after?: unknown }
export async function audit(c: Pick<Ctx, 'db' | 'session' | 'requestId'>, e: AuditEntry) {
  const role = c.session.app === 'admin' ? c.session.roles.filter((r) => r !== 'RIDER' && r !== 'DRIVER').join('+') : c.session.app.toUpperCase();
  await c.db.query(`
    INSERT INTO audit_log (actor_id, actor_role, action, subject_type, subject_id, reason, before, after, request_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
  [c.session.userId, role, e.action, e.subjectType, e.subjectId ?? null, e.reason ?? null,
    e.before === undefined ? null : JSON.stringify(e.before), e.after === undefined ? null : JSON.stringify(e.after), c.requestId]);
}
