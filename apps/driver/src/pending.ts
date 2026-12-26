import { useCallback, useEffect, useRef, useState } from 'react';
import type { Ride } from '@ride/contracts';
import { ApiError, newKey, readStored, useApi, writeStored } from '@ride/ui';

export interface PendingAction { key: string; path: string; body: object; label: string; at: string }

/**
 * One trip action at a time. If its answer is lost, it stays on the phone and is sent again with the same key,
 * after the positions that belong before it. The screen keeps showing what the server last confirmed.
 */
export function usePending(userId: string, flushGps: () => Promise<void>, on: { ride: (r: Ride) => void; refused: (e: ApiError) => void }) {
  const api = useApi();
  const store = `driver:action:${userId}`;
  const [pending, setPending] = useState<PendingAction | null>(() => readStored<PendingAction | null>(store, null));
  const [busy, setBusy] = useState(false);
  const live = useRef({ on, flushGps, running: false });
  live.current.on = on;
  live.current.flushGps = flushGps;

  const send = useCallback(async (a: PendingAction) => {
    const l = live.current;
    if (l.running) return;
    l.running = true;
    setBusy(true);
    try {
      await l.flushGps();
      const ride = await api.post<Ride>(a.path, a.body, a.key);
      writeStored(store, null); setPending(null);
      l.on.ride(ride);
    } catch (e) {
      if (e instanceof ApiError && !e.lost && e.status < 500 && e.status !== 429 && e.status !== 401) {
        writeStored(store, null); setPending(null);
        l.on.refused(e);
      } else { writeStored(store, a); setPending(a); }
    } finally { l.running = false; setBusy(false); }
  }, [api, store]);

  const perform = useCallback((label: string, path: string, body: object = {}) => send({ key: newKey(), path, body, label, at: new Date().toISOString() }), [send]);

  useEffect(() => {
    if (!pending) return;
    const again = () => void send(pending);
    const t = setInterval(again, 3000);
    window.addEventListener('online', again);
    return () => { clearInterval(t); window.removeEventListener('online', again); };
  }, [pending, send]);

  return { pending, busy, perform };
}
export type Pending = ReturnType<typeof usePending>;
