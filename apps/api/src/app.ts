import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { createFakeProviders, createLiveProviders, createPilotProviders, type FakeProviders, type Providers } from '@ride/providers';
import { financeCsv } from './admin/finance';
import type { AppContext } from './core/app-context';
import type { Config } from './core/config';
import { mountDemoGate } from './core/demo-gate';
import { createPool, one, transaction } from './core/db';
import { AppError } from './core/errors';
import { APP_HEADER, cookieName, errorHandler, findSession, mount, readCookie, requestId } from './core/http';
import { SocketRealtime } from './core/realtime';
import { audit } from './core/records';
import { Worker } from './core/worker';
import { handlers } from './handlers';
import { handlePaymentWebhook } from './modules/payments';
import { graphSource } from './modules/places';
import { hasPermission } from '@ride/domain';

export interface Platform { context: AppContext; listen(port?: number): Promise<number>; close(): Promise<void> }

const APPS = { abiria: 'rider', dereva: 'driver', admin: 'admin' } as const;

export async function createPlatform(config: Config, env: NodeJS.ProcessEnv, opts: { worker?: boolean; quiet?: boolean } = {}): Promise<Platform> {
  const pool = createPool(config.databaseUrl);
  const graph = (zoneId: string) => graphSource(pool, zoneId);
  let fakes: FakeProviders | null = null;
  let providers: Providers;
  if (config.mode === 'demo') providers = fakes = createFakeProviders(graph, config.secret);
  else if (config.mode === 'pilot') providers = createPilotProviders(graph, config.secret);
  else providers = createLiveProviders(env);

  const web = express();
  const http = createServer(web);
  const realtime = new SocketRealtime(http, pool, config.allowedOrigins);
  const context: AppContext = {
    config, pool, providers, fakes, realtime, wake: () => worker.wake(),
    // Callers pass ids and codes only: no phone numbers, PINs, secrets or coordinates.
    log: (level, message, fields) => { if (!opts.quiet) console[level](JSON.stringify({ level, message, at: new Date().toISOString(), ...fields })); },
  };
  const worker = new Worker(context);

  web.disable('x-powered-by');
  if (config.trustProxy) web.set('trust proxy', 1);
  web.use(requestId);
  web.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: { 'connect-src': ["'self'", 'ws:', 'wss:'], 'style-src': ["'self'", "'unsafe-inline'"], ...(config.mode === 'demo' || !config.trustProxy ? { 'upgrade-insecure-requests': null } : {}) },
    },
    strictTransportSecurity: config.mode === 'demo' ? false : undefined,
  }));
  web.post('/v1/webhooks/payments', express.text({ type: '*/*', limit: '32kb' }), async (req, res) => {
    res.json(await handlePaymentWebhook(context, typeof req.body === 'string' ? req.body : '', req.header('x-signature')));
  });
  mountDemoGate(web, config);
  web.use(express.json({ limit: '100kb' }));

  web.get('/healthz', async (_req, res) => {
    const q = await one(pool, 'SELECT count(*)::int AS stuck FROM outbox WHERE sent_at IS NULL AND attempts >= 3');
    res.json({ ok: true, stuckJobs: q!.stuck });
  });
  mount(web, context, handlers);

  web.get('/v1/files/:key', async (req, res) => {
    const key = req.params.key;
    if (!providers.documents.verify(key, Number(req.query.expires), String(req.query.signature ?? ''))) throw new AppError('FORBIDDEN');
    const f = await providers.documents.read(key);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.type(f.contentType).send(f.body);
  });
  web.get('/v1/admin/finance.csv', async (req, res) => {
    // A download link cannot send the app header, so the admin cookie alone is read. This route changes nothing but the log.
    const session = await findSession(pool, 'admin', readCookie(req.headers.cookie, cookieName('admin')));
    if (!session) throw new AppError('UNAUTHENTICATED');
    if (!hasPermission(session.roles, 'finance.read')) throw new AppError('FORBIDDEN');
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : undefined;
    const { day, csv } = await financeCsv(pool, date);
    await transaction(pool, (db) => audit({ db, session, requestId: res.locals.requestId }, { action: 'finance.exported', subjectType: 'day', subjectId: day }));
    res.setHeader('Content-Disposition', `attachment; filename="fedha-${day}.csv"`);
    res.type('text/csv').send(csv);
  });
  if (fakes) (await import('./modules/demo')).mountDemo(web, context, fakes);
  web.use('/v1', () => { throw new AppError('NOT_FOUND'); });

  if (config.webDist) {
    for (const [path, app] of Object.entries(APPS)) {
      const dir = resolve(config.webDist, app);
      if (!existsSync(join(dir, 'index.html'))) throw new Error(`No web build in ${dir}`);
      web.use(`/${path}`, express.static(dir, {
        setHeaders: (res, file) => res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache'),
      }));
    }
    web.get('/', (_req, res) => res.redirect('/abiria/'));
  }
  web.use(errorHandler(context));

  return {
    context,
    listen: (port = config.port) => new Promise((done, fail) => {
      http.once('error', fail);
      http.listen(port, config.host, () => {
        if (opts.worker !== false) worker.start();
        done((http.address() as { port: number }).port);
      });
    }),
    close: async () => {
      await worker.stop();
      await realtime.close();
      await new Promise<void>((r) => { http.close(() => r()); http.closeAllConnections(); });
      await pool.end();
    },
  };
}
export { APP_HEADER };
