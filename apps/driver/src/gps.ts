import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LatLng } from '@ride/domain';
import { ApiError, network, readStored, useApi, writeStored } from '@ride/ui';

interface Point extends LatLng { seq: number; accuracyM: number; recordedAt: string }
export type Fix = LatLng & { accuracyM: number };
export type Locate = () => Promise<Fix>;

const MAX_BUFFER = 2000;
const BATCH = 200;

/** The phone's own GPS. It is asked for only when the driver goes on duty. */
export const phoneGps: Locate = () => new Promise((done, fail) => {
  if (!navigator.geolocation) return fail(new ApiError('GPS', 'Simu hii haina GPS inayoweza kutumika.', 400));
  navigator.geolocation.getCurrentPosition(
    (p) => done({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy }),
    (e) => fail(new ApiError('GPS', e.code === e.PERMISSION_DENIED ? 'Umekataa ruhusa ya eneo. Iwashe kwenye mipangilio ya simu ili upokee safari.' : 'GPS haijapata mahali ulipo. Sogea sehemu ya wazi kisha ujaribu tena.', 400)),
    { enableHighAccuracy: true, timeout: 15_000, maximumAge: 2000 },
  );
});

/**
 * Records positions with the time they were taken and keeps them on the phone until the server has them.
 * Order comes from `seq`, which only grows, also across reloads.
 */
export function useGps(userId: string, locate: Locate, active: boolean, everyMs: number) {
  const api = useApi();
  const key = `driver:gps:${userId}`;
  const buffer = useRef<Point[] | null>(null);
  buffer.current ??= readStored<Point[]>(key, []);
  const lastSeq = useRef(0);
  const sending = useRef<Promise<void> | null>(null);
  const [state, setState] = useState<{ at: LatLng | null; waiting: number; error: string | null }>({ at: null, waiting: buffer.current.length, error: null });
  const source = useRef(locate);
  source.current = locate;

  const flush = useCallback((): Promise<void> => {
    // With nothing to send the job below would end before `sending` is set, and would then block every later one.
    if (!sending.current && !buffer.current!.length) return Promise.resolve();
    sending.current ??= (async () => {
      try {
        while (buffer.current!.length) {
          const points = buffer.current!.slice(0, BATCH);
          try {
            await api.post('/driver/positions', { points });
          } catch (e) {
            // A batch the server refuses would block every later one, so only lost batches are kept.
            if (!(e instanceof ApiError) || e.lost || e.status >= 500 || e.status === 429 || e.status === 401) throw e;
          }
          const sent = points.at(-1)!.seq;
          buffer.current = buffer.current!.filter((p) => p.seq > sent);
          writeStored(key, buffer.current);
          setState((s) => ({ ...s, waiting: buffer.current!.length }));
        }
      } finally { sending.current = null; }
    })();
    return sending.current;
  }, [api, key]);

  const record = useCallback(async () => {
    const fix = await source.current();
    lastSeq.current = Math.max(lastSeq.current + 1, Date.now(), (buffer.current!.at(-1)?.seq ?? 0) + 1);
    buffer.current = [...buffer.current!, { ...fix, accuracyM: Math.min(10_000, fix.accuracyM), seq: lastSeq.current, recordedAt: new Date(Date.now() - network.skewMs).toISOString() }].slice(-MAX_BUFFER);
    writeStored(key, buffer.current);
    setState({ at: { lat: fix.lat, lng: fix.lng }, waiting: buffer.current.length, error: null });
  }, [key]);

  /** Takes one reading now and makes sure the server has it. */
  const report = useCallback(async () => { await record(); await flush(); }, [record, flush]);

  useEffect(() => {
    if (!active) return;
    let stop = false;
    const tick = () => { if (!stop) void report().catch((e: unknown) => { if (!stop && e instanceof ApiError && !e.lost) setState((s) => ({ ...s, error: e.message })); }); };
    tick();
    const t = setInterval(tick, everyMs);
    window.addEventListener('online', tick);
    return () => { stop = true; clearInterval(t); window.removeEventListener('online', tick); };
  }, [active, everyMs, report]);

  return useMemo(() => ({ ...state, flush, record, report }), [state, flush, record, report]);
}
export type Gps = ReturnType<typeof useGps>;
