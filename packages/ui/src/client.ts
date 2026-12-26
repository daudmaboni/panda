import type { ApiErrorBody, AppName } from '@ride/contracts';

const TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, readonly details: Record<string, unknown> = {}, readonly retryable = false) { super(message); }
  /** The answer never arrived, so the request may or may not have taken effect. */
  get lost() { return this.status === 0; }
  get fields() { return (this.details.fields ?? {}) as Record<string, string>; }
}

type Listener = () => void;
/** Whether the server is reachable right now, judged by real requests and not only by the phone's own guess. */
export const network = {
  online: typeof navigator === 'undefined' || navigator.onLine,
  lastSeen: Date.now(),
  /** How far this phone's clock is ahead of the server's. */
  skewMs: 0,
  listeners: new Set<Listener>(),
  set(online: boolean) {
    if (online) network.lastSeen = Date.now();
    if (online === network.online) return;
    network.online = online;
    network.listeners.forEach((l) => l());
  },
  subscribe(l: Listener) { network.listeners.add(l); return () => { network.listeners.delete(l); }; },
};

export const newKey = (): string => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export class Api {
  onSignedOut: (() => void) | null = null;
  constructor(readonly app: AppName) {}

  async call<T>(method: string, path: string, body?: unknown, key?: string): Promise<T> {
    let res: Response;
    let text: string;
    try {
      res = await fetch(`/v1${path}`, {
        method, credentials: 'same-origin', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'X-App': this.app, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(key ? { 'Idempotency-Key': key } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      text = await res.text();
    } catch {
      network.set(false);
      throw new ApiError('NETWORK', 'Hakuna mtandao. Tutajaribu tena ukirudi.', 0, {}, true);
    }
    let json: unknown;
    try { json = JSON.parse(text); } catch { json = null; }
    // A gateway page is not an answer from the server.
    if (json === null || typeof json !== 'object') {
      network.set(false);
      throw new ApiError('NETWORK', 'Seva haijajibu. Tutajaribu tena.', 0, {}, true);
    }
    network.set(true);
    const skew = Date.now() - Date.parse(res.headers.get('date') ?? '');
    // The header only counts whole seconds, so small changes are noise. Following them would shuffle GPS times.
    if (Math.abs(skew - network.skewMs) > 2500) network.skewMs = Math.abs(skew) > 2500 ? skew : 0;
    if (!res.ok) {
      const e = (json as ApiErrorBody).error;
      if (res.status === 401 && e?.code === 'UNAUTHENTICATED') this.onSignedOut?.();
      throw new ApiError(e?.code ?? 'INTERNAL', e?.message ?? 'Hitilafu imetokea. Jaribu tena.', res.status, e?.details, e?.retryable);
    }
    return json as T;
  }
  get<T>(path: string) { return this.call<T>('GET', path); }
  post<T>(path: string, body: unknown = {}, key = newKey()) { return this.call<T>('POST', path, body, key); }
  put<T>(path: string, body: unknown, key = newKey()) { return this.call<T>('PUT', path, body, key); }
  patch<T>(path: string, body: unknown) { return this.call<T>('PATCH', path, body); }
}

export const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : 'Hitilafu imetokea. Jaribu tena.');
