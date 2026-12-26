import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AppName, Me, RealtimeEvent } from '@ride/contracts';
import { io } from 'socket.io-client';
import { Api, ApiError, network, newKey } from './client';

export const ApiContext = createContext<Api>(null as unknown as Api);
export const useApi = () => useContext(ApiContext);
export const useOnline = () => useSyncExternalStore(network.subscribe, () => network.online);

/** Remembers a small choice or draft on this device. Never used for anything the server decides. */
export function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => readStored(key, initial));
  const set = useCallback((v: T | ((old: T) => T)) => setValue((old) => {
    const next = typeof v === 'function' ? (v as (o: T) => T)(old) : v;
    writeStored(key, next);
    return next;
  }), [key]);
  return [value, set] as const;
}
export function readStored<T>(key: string, fallback: T): T {
  try { const s = localStorage.getItem(key); return s === null ? fallback : JSON.parse(s) as T; } catch { return fallback; }
}
export function writeStored(key: string, value: unknown) {
  try { if (value === null || value === undefined) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage is full or blocked: the app still works */ }
}

const cache = new Map<string, unknown>();
/** Forgets everything one person left in this browser: snapshots, drafts and queues. */
export function forget(userId: string) {
  cache.clear();
  try {
    sessionStorage.clear();
    for (const k of Object.keys(localStorage)) if (k.includes(userId) || k.endsWith(':draft') || k.startsWith('me:')) localStorage.removeItem(k);
  } catch { /* storage is blocked, so nothing was kept */ }
}
const inTab = <T,>(key: string): T | undefined => { try { const s = sessionStorage.getItem(`snap:${key}`); return s ? JSON.parse(s) as T : undefined; } catch { return undefined; } };

/**
 * Loads a snapshot and keeps it fresh. An answer that was overtaken by a newer request is thrown away.
 * `keepInTab` lets the last snapshot survive a reload without a network. It is gone when the tab closes.
 */
export function useResource<T>(key: string | null, load: () => Promise<T>, everyMs = 0, keepInTab = false) {
  const [state, setState] = useState<{ key: string | null; data?: T; error?: ApiError }>(() => ({ key, data: key ? (cache.get(key) ?? (keepInTab ? inTab<T>(key) : undefined)) as T : undefined }));
  const latest = useRef({ key, load, ticket: 0 });
  latest.current.key = key;
  latest.current.load = load;

  const refresh = useCallback(async () => {
    const { key: k, load: l } = latest.current;
    if (!k) return;
    const ticket = ++latest.current.ticket;
    try {
      const data = await l();
      if (ticket !== latest.current.ticket || latest.current.key !== k) return;
      cache.set(k, data);
      setState({ key: k, data });
    } catch (e) {
      if (ticket !== latest.current.ticket || latest.current.key !== k) return;
      const error = e instanceof ApiError ? e : new ApiError('INTERNAL', 'Hitilafu imetokea. Jaribu tena.', 500);
      setState((s) => ({ key: k, data: s.key === k ? s.data : cache.get(k) as T, error }));
    }
  }, []);
  const set = useCallback((data: T) => {
    latest.current.ticket++;
    if (latest.current.key) cache.set(latest.current.key, data);
    setState({ key: latest.current.key, data });
  }, []);

  useEffect(() => { void refresh(); }, [key, refresh]);
  useEffect(() => {
    if (keepInTab && state.key && state.data !== undefined) try { sessionStorage.setItem(`snap:${state.key}`, JSON.stringify(state.data)); } catch { /* a full store only costs the offline reload */ }
  }, [keepInTab, state]);
  useEffect(() => {
    if (!everyMs || !key) return;
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, everyMs);
    return () => clearInterval(t);
  }, [everyMs, key, refresh]);
  useEffect(() => {
    // A phone that wakes up or finds a network again asks the server first.
    const wake = () => { if (!document.hidden) void refresh(); };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => { window.removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake); };
  }, [refresh]);

  const current = state.key === key ? state : { key, data: key ? cache.get(key) as T | undefined : undefined, error: undefined };
  return { data: current.data, error: current.error, loading: !!key && current.data === undefined && !current.error, refresh, set };
}

/** Runs one server action at a time. A retry after a lost answer reuses the same key, so nothing happens twice. */
export function useAction<A extends unknown[], R>(run: (key: string, ...args: A) => Promise<R>, opts: { onDone?: (r: R) => void; onError?: (e: ApiError) => void } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const live = useRef({ run, opts, busy: false, key: '', signature: '' });
  live.current.run = run;
  live.current.opts = opts;
  const start = useCallback(async (...args: A): Promise<R | undefined> => {
    const l = live.current;
    if (l.busy) return undefined;
    const signature = JSON.stringify(args);
    if (!l.key || l.signature !== signature) { l.key = newKey(); l.signature = signature; }
    l.busy = true;
    setBusy(true); setError(null);
    try {
      const r = await l.run(l.key, ...args);
      l.key = '';
      l.opts.onDone?.(r);
      return r;
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError('INTERNAL', 'Hitilafu imetokea. Jaribu tena.', 500);
      if (!err.lost) l.key = '';
      setError(err);
      l.opts.onError?.(err);
      return undefined;
    } finally { l.busy = false; setBusy(false); }
  }, []);
  const clear = useCallback(() => setError(null), []);
  return { run: start, busy, error, clear };
}

export function useRealtime(app: AppName, enabled: boolean, onEvent: (e: RealtimeEvent | null) => void) {
  const [connected, setConnected] = useState(false);
  const handler = useRef(onEvent);
  handler.current = onEvent;
  useEffect(() => {
    if (!enabled) return;
    const socket = io({ auth: { app }, transports: ['websocket', 'polling'], reconnectionDelayMax: 8000 });
    // Events may have been missed while away, so every connection starts with a fresh snapshot.
    socket.on('connect', () => { setConnected(true); handler.current(null); });
    socket.on('disconnect', () => setConnected(false));
    socket.on('event', (e: RealtimeEvent) => handler.current(e));
    return () => { socket.close(); };
  }, [app, enabled]);
  return connected;
}

export function useSession(api: Api) {
  const [me, setMe] = useState<Me | null | undefined>(() => readStored<Me | null>(`me:${api.app}`, null) ?? undefined);
  const apply = useCallback((m: Me | null) => { writeStored(`me:${api.app}`, m); if (!m) cache.clear(); setMe(m); }, [api]);
  const [failed, setFailed] = useState(false);
  const check = useCallback(() => {
    setFailed(false);
    api.get<Me>('/me').then(apply).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 401) apply(null);
      else setFailed(true);
    });
  }, [api, apply]);
  useEffect(() => {
    api.onSignedOut = () => apply(null);
    check();
    window.addEventListener('online', check);
    return () => window.removeEventListener('online', check);
  }, [api, apply, check]);
  const signOut = useCallback(async () => { await api.post('/auth/logout'); if (me) forget(me.id); apply(null); }, [api, apply, me]);
  return { me, setMe: apply, signOut, failed: failed && me === undefined, retry: check };
}

/** Seconds until an instant, corrected for a phone clock that is wrong. */
export function useSecondsLeft(iso: string | null | undefined) {
  const calc = () => (iso ? Math.max(0, Math.ceil((Date.parse(iso) - Date.now() + network.skewMs) / 1000)) : 0);
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    if (!iso) return;
    const t = setInterval(() => setLeft(calc()), 500);
    return () => clearInterval(t);
  }, [iso]);
  return left;
}

const parseHash = () => location.hash.replace(/^#\/?/, '').split('?')[0]!.split('/').filter(Boolean);
export function useRoute() {
  const [parts, setParts] = useState(parseHash);
  useEffect(() => {
    const on = () => { setParts(parseHash()); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return parts;
}
export const go = (path: string) => { location.hash = `/${path}`; };
