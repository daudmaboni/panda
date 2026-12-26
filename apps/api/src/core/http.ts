import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response, Router } from 'express';
import { ZodError, type z } from 'zod';
import { endpoints, type AppName, type Endpoint } from '@ride/contracts';
import { hasPermission } from '@ride/domain';
import type { AppContext, Ctx, Session } from './app-context';
import { derivePin, sha256 } from './crypto';
import { all, one, transaction, type Db } from './db';
import { AppError } from './errors';

type Name = keyof typeof endpoints;
type Handler<E> = E extends Endpoint<infer P, infer Q, infer B, infer R>
  ? (c: Ctx<z.output<P>, z.output<Q>, z.output<B>>) => Promise<z.input<R>>
  : never;
export type Handlers = { [K in Name]: Handler<(typeof endpoints)[K]> };

export const cookieName = (app: AppName) => `ride_${app}`;
export const APP_HEADER = 'x-app';

export function readCookie(header: string | undefined, name: string) {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export async function findSession(db: Db, app: string, token: string | undefined): Promise<Session | null> {
  if (!token || !['rider', 'driver', 'admin'].includes(app)) return null;
  const s = await one(db, `
    SELECT s.id, s.user_id, s.app, u.name, u.phone_e164
      FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.app = $2 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'ACTIVE'`, [sha256(token), app]);
  if (!s) return null;
  const roles = (await all(db, 'SELECT role FROM user_roles WHERE user_id = $1', [s.user_id])).map((r) => r.role as string);
  return { id: s.id, userId: s.user_id, app: s.app, roles, name: s.name, phone: s.phone_e164 };
}

/** Fixed one-minute windows held in memory. A second API instance would need a shared store. */
export function rateLimiter(limit: number) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (key: string) => {
    const now = Date.now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    const h = hits.get(key);
    if (!h || h.reset < now) { hits.set(key, { count: 1, reset: now + 60_000 }); return; }
    if (++h.count > limit) throw new AppError('RATE_LIMITED');
  };
}

function authorize(ep: Endpoint, s: Session | null) {
  if (ep.audience === 'public') return;
  if (!s) throw new AppError('UNAUTHENTICATED');
  if (ep.audience === 'any') return;
  if (ep.audience === 'party' ? s.app === 'admin' : s.app !== ep.audience) throw new AppError('FORBIDDEN');
  if (ep.permission && !hasPermission(s.roles, ep.permission)) throw new AppError('FORBIDDEN');
}

const DERIVED_PIN = '@derived';

/** Claims the key inside the request's own transaction, so an effect and its stored answer are saved together. */
async function withIdempotency(c: Ctx, req: Request, ep: Endpoint, run: () => Promise<unknown>) {
  const key = req.header('idempotency-key');
  if (!key || key.length > 100) throw new AppError('IDEMPOTENCY_KEY_REQUIRED');
  const scope = `${c.session.app}:${c.session.userId}`;
  const bodyHash = sha256(JSON.stringify([ep.method, ep.path, c.params, c.body]));
  await c.db.query('DELETE FROM idempotency_keys WHERE scope = $1 AND key = $2 AND expires_at < now()', [scope, key]);
  // A concurrent request with the same key waits here until the first one commits or rolls back.
  const claimed = await c.db.query(`
    INSERT INTO idempotency_keys (scope, key, body_hash, expires_at) VALUES ($1, $2, $3, now() + interval '24 hours')
    ON CONFLICT DO NOTHING`, [scope, key, bodyHash]);
  if (!claimed.rowCount) {
    const saved = await one(c.db, 'SELECT body_hash, response FROM idempotency_keys WHERE scope = $1 AND key = $2', [scope, key]);
    if (!saved || saved.body_hash !== bodyHash) throw new AppError('IDEMPOTENCY_CONFLICT');
    if (saved.response?.pin === DERIVED_PIN) saved.response.pin = derivePin(c.app.config.secret, saved.response.id);
    return { replayed: true, body: saved.response };
  }
  try {
    const body = (await run()) as Record<string, unknown>;
    const stored = body.pin ? { ...body, pin: DERIVED_PIN } : body;
    await c.db.query('UPDATE idempotency_keys SET status = 200, response = $3 WHERE scope = $1 AND key = $2', [scope, key, JSON.stringify(stored)]);
    return { replayed: false, body };
  } catch (err) {
    if (err instanceof AppError && err.commit) await c.db.query('DELETE FROM idempotency_keys WHERE scope = $1 AND key = $2', [scope, key]);
    throw err;
  }
}

export function mount(router: Router, app: AppContext, handlers: Handlers) {
  const general = rateLimiter(app.config.requestsPerMinute);
  const auth = rateLimiter(app.config.authRequestsPerMinute);
  for (const name of Object.keys(endpoints) as Name[]) {
    const ep = endpoints[name] as Endpoint;
    const handler = handlers[name] as unknown as (c: Ctx) => Promise<unknown>;
    const method = ep.method.toLowerCase() as 'get' | 'post' | 'patch' | 'put';
    router[method](ep.path, async (req: Request, res: Response) => {
      const appName = req.header(APP_HEADER) ?? '';
      // The custom header cannot be sent cross-site without CORS approval, which this API never gives.
      if (ep.method !== 'GET' && !appName) throw new AppError('FORBIDDEN');
      const ip = req.ip ?? 'unknown';
      if (ep.path.startsWith('/v1/auth/')) auth(ip);
      const session = await findSession(app.pool, appName, readCookie(req.headers.cookie, cookieName(appName as AppName)));
      general(session ? session.id : ip);
      authorize(ep, session);

      const after: (() => unknown)[] = [];
      const c: Ctx = {
        app, db: app.pool, session: session!, ip, requestId: res.locals.requestId,
        params: ep.params.parse(req.params), query: ep.query.parse(req.query), body: ep.body.parse(req.body ?? {}),
        after: (fn) => { after.push(fn); },
        setSessionCookie: (token, a) => {
          const flags = `; Path=/; HttpOnly; SameSite=Strict${app.config.mode === 'production' || req.secure ? '; Secure' : ''}`;
          const age = token ? app.config.sessionDays * 86_400 : 0;
          res.append('Set-Cookie', `${cookieName(a)}=${token ?? ''}; Max-Age=${age}${flags}`);
        },
      };

      let body: unknown;
      if (ep.method === 'GET') {
        body = await handler(c);
      } else {
        body = await transaction(app.pool, async (db) => {
          c.db = db;
          if (!ep.idempotent) return handler(c);
          const r = await withIdempotency(c, req, ep, () => handler(c));
          if (r.replayed) res.setHeader('Idempotency-Replayed', 'true');
          return r.body;
        });
        app.wake();
      }
      for (const fn of after) await fn();
      // Outside production every answer is checked against the published contract.
      if (app.config.mode !== 'production') {
        const check = ep.response.safeParse(body);
        if (!check.success) throw new Error(`${ep.method} ${ep.path} broke its contract: ${check.error.message}`);
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(body);
    });
  }
}

export const requestId = (_req: Request, res: Response, next: NextFunction) => {
  res.locals.requestId = randomUUID();
  res.setHeader('X-Request-Id', res.locals.requestId);
  next();
};

export const errorHandler = (app: AppContext) => (err: unknown, req: Request, res: Response, _next: NextFunction) => {
  let e: AppError;
  if (err instanceof AppError) e = err;
  else if (err instanceof ZodError) {
    const fields = Object.fromEntries(err.issues.map((i) => [i.path.join('.') || '_', i.message]));
    e = new AppError('VALIDATION', { details: { fields } });
  } else if ((err as { type?: string })?.type?.startsWith('entity.')) e = new AppError('VALIDATION');
  else e = new AppError('INTERNAL');
  if (e.status >= 500) app.log('error', 'request failed', { requestId: res.locals.requestId, method: req.method, path: req.route?.path ?? 'unmatched', error: String((err as Error)?.stack ?? err) });
  res.status(e.status).json({ error: { code: e.code, message: e.message, requestId: res.locals.requestId, retryable: e.status >= 500 || e.status === 429, details: e.details } });
};
