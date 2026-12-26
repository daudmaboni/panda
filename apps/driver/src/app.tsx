import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { DriverState, Place, Ride, ZoneMap } from '@ride/contracts';
import type { LatLng } from '@ride/domain';
import { DEMO, Header, Icon, Loaded, readStored, useApi, useRealtime, useResource, useRoute, useToast, type Signed } from '@ride/ui';
import { AccountPage } from './account';
import { phoneGps, useGps, type Locate } from './gps';
import { usePending } from './pending';
import { ReportPage } from './report';
import { WorkPage } from './work';

const DemoDrive = import.meta.env.VITE_DEMO === 'true' ? lazy(() => import('./demo-gps').then((m) => ({ default: m.DemoDrive }))) : null;
const TABS = [['', 'wheel', 'Kazi'], ['ripoti', 'chart', 'Ripoti'], ['akaunti', 'person', 'Akaunti']] as const;

/** Where the pretend GPS of the demo build is. Outside the demo build the phone's own GPS is used. */
function useDemoPosition(userId: string, places: Place[] | undefined) {
  const api = useApi();
  const storeKey = `driver:demo-at:${userId}`;
  const [at, setAt] = useState<LatLng | null>(() => (DEMO ? readStored<LatLng | null>(storeKey, null) : null));
  const accounts = useResource(DEMO && !at ? 'demo-near' : null, async () => (DEMO ? api.get<{ items: { id: string; near?: string }[] }>('/demo/accounts') : { items: [] }));
  const start = useMemo(() => {
    const p = places?.find((x) => x.name === accounts.data?.items.find((a) => a.id === userId)?.near) ?? places?.[0];
    return p ? { lat: p.lat, lng: p.lng } : null;
  }, [places, accounts.data, userId]);
  return { at: at ?? start, setAt, storeKey };
}

/** A web page loses GPS when the screen goes dark, so the screen stays on while the driver is on duty. */
function useScreenOn(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stop = false;
    // The browser drops the lock whenever another app comes to the front, so it is asked for again on return.
    const hold = () => {
      if (document.visibilityState !== 'visible') return;
      void navigator.wakeLock.request('screen').then((l) => { if (stop) void l.release(); else lock = l; }).catch(() => { /* low battery: the driver keeps the screen on by hand */ });
    };
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => { stop = true; document.removeEventListener('visibilitychange', hold); void lock?.release(); };
  }, [active]);
}

export function DriverApp({ session }: { session: Signed }) {
  const api = useApi();
  const toast = useToast();
  const [tab = ''] = useRoute();
  const me = session.me.id;
  const state = useResource<DriverState>(`driver:${me}`, () => api.get<DriverState>('/driver/state'), 5000, true);
  const s = state.data;
  const slug = s?.zone?.slug;
  const places = useResource(slug ? `places:${slug}` : null, async () => (await api.get<{ items: Place[] }>(`/places?zone=${slug}`)).items, 0, true);
  const map = useResource(slug ? `map:${slug}` : null, () => api.get<ZoneMap>(`/zones/${slug}/map`), 0, true);
  useRealtime('driver', true, () => void state.refresh());

  const demo = useDemoPosition(me, places.data);
  const demoAt = useRef(demo.at);
  demoAt.current = demo.at;
  const locate: Locate = DEMO ? async () => { if (!demoAt.current) throw new Error('No demo position yet'); return { ...demoAt.current, accuracyM: 8 }; } : phoneGps;
  const live = !!s?.ride && ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(s.ride.state);
  const gps = useGps(me, locate, !!s?.online || live, live ? 5000 : 12_000);

  useScreenOn(!!s?.online || live);

  const [finished, setFinished] = useState<Ride | null>(null);
  const actions = usePending(me, gps, {
    ride: (r) => { if (r.state === 'COMPLETED') setFinished(r); void state.refresh(); },
    refused: (e) => { toast(e.message, { bad: true }); void state.refresh(); },
  });

  // A trip that vanishes was closed by someone else, and the driver should hear why.
  const before = useRef<string | null>(null);
  const rideId = s ? s.ride?.id ?? null : before.current;
  useEffect(() => {
    const gone = before.current;
    before.current = rideId;
    if (!gone || rideId || finished?.id === gone) return;
    void api.get<Ride>(`/rides/${gone}`).then((r) => {
      if (r.state === 'CANCELLED' && r.closedBy !== 'DRIVER') toast(`${r.closedBy === 'RIDER' ? 'Abiria' : 'Mhudumu'} ameghairi safari ${r.code}. Unaweza kupokea nyingine.`, { bad: true });
      if (r.state === 'COMPLETED') setFinished(r);
    }).catch(() => { /* the next snapshot still shows where things stand */ });
  }, [rideId, finished, api, toast]);

  // A new offer also buzzes, because the phone may be in a pocket or a holder.
  const offerIds = s?.offers.map((o) => o.id).join() ?? '';
  useEffect(() => { if (offerIds) navigator.vibrate?.([180, 90, 180]); }, [offerIds]);
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);

  return (
    <>
      <Header session={session} suffix="Dereva" />
      <Loaded of={state} lines={6}>{(d) => (
        tab === 'ripoti' ? <ReportPage /> : tab === 'akaunti' || (d.status !== 'APPROVED' && !d.ride)
          ? <AccountPage session={session} state={d} onState={state.set} />
          : (
            <WorkPage state={d} gps={gps} actions={actions} map={map.data} places={places.data} finished={finished} onCloseFinished={() => setFinished(null)} onState={state.set} onRefresh={state.refresh}
              demoTools={DemoDrive && demo.at && <Suspense><DemoDrive ride={d.ride} at={demo.at} gps={gps} storeKey={demo.storeKey} onMove={(p) => { demoAt.current = p; demo.setAt(p); }} /></Suspense>} />
          )
      )}</Loaded>
      <nav className="tabs" aria-label="Sehemu za app">{TABS.map(([path, icon, name]) => <a key={path} href={`#/${path}`} aria-current={tab === path ? 'page' : undefined}><Icon name={icon} />{name}</a>)}</nav>
    </>
  );
}
