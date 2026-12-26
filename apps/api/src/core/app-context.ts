import type { FakeProviders, Providers } from '@ride/providers';
import type { AppName, RealtimeEvent } from '@ride/contracts';
import type { Config } from './config';
import type { Db, Pool } from './db';

export interface Realtime { publish(rooms: string[], event: RealtimeEvent): void; endSession(sessionId: string): void }

export interface AppContext {
  config: Config;
  pool: Pool;
  providers: Providers;
  /** Present only in demo mode. */
  fakes: FakeProviders | null;
  realtime: Realtime;
  /** Asks the worker to run now instead of waiting for its next tick. */
  wake(): void;
  log(level: 'info' | 'error', message: string, fields?: Record<string, unknown>): void;
}

export interface Session { id: string; userId: string; app: AppName; roles: string[]; name: string | null; phone: string }

export interface Ctx<P = any, Q = any, B = any> {
  app: AppContext;
  db: Db;
  session: Session;
  params: P;
  query: Q;
  body: B;
  requestId: string;
  ip: string;
  /** Runs after the transaction has been committed. */
  after(fn: () => unknown): void;
  setSessionCookie(token: string | null, app: AppName): void;
}
