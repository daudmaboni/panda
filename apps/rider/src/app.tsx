import { useCallback, useEffect, useState } from 'react';
import type { Me, Place, Ride, ZoneMap } from '@ride/contracts';
import { isTerminal } from '@ride/domain';
import { Button, Empty, ErrorText, Field, Header, HelpSheet, IconButton, Notice, Rows, Sheet, Skeleton, useAction, useApi, useRealtime, useResource, useStored, type Signed } from '@ride/ui';
import { Booking } from './booking';
import { HistorySheet } from './history';
import { RideView } from './ride';

interface Meta { zones: { slug: string; name: string; city: string }[] }
type Open = 'history' | 'account' | 'help' | null;

export function RiderApp({ session }: { session: Signed }) {
  const api = useApi();
  const [open, setOpen] = useState<Open>(null);
  const [zone, setZone] = useStored<string | null>('rider:zone', null);
  const meta = useResource('meta', () => api.get<Meta>('/meta'));
  const slug = meta.data?.zones.find((z) => z.slug === zone)?.slug ?? meta.data?.zones[0]?.slug ?? zone;
  const places = useResource(slug ? `places:${slug}` : null, async () => (await api.get<{ items: Place[] }>(`/places?zone=${slug}`)).items);
  const map = useResource(slug ? `map:${slug}` : null, () => api.get<ZoneMap>(`/zones/${slug}/map`));

  // The finished ride stays on screen until the rider closes it, also after a reload.
  const [shownId, setShownId] = useStored<string | null>(`rider:ride:${session.me.id}`, null);
  const ride = useResource<Ride | null>('active-ride', async () => {
    const { ride: active } = await api.get<{ ride: Ride | null }>('/rides/active');
    if (active) return active;
    return shownId ? api.get<Ride>(`/rides/${shownId}`).catch(() => null) : null;
  }, 5000);
  const current = ride.data ?? null;
  useEffect(() => { if (current && current.id !== shownId) setShownId(current.id); }, [current, shownId, setShownId]);
  useRealtime('rider', true, () => void ride.refresh());
  const setRide = useCallback((r: Ride) => ride.set(r), [ride.set]);
  const close = () => { setShownId(null); ride.set(null); };

  if (!session.me.name) return <NameForm session={session} />;
  return (
    <>
      <Header session={session}>
        <IconButton name="history" label="Historia ya safari" onClick={() => setOpen('history')} />
        <IconButton name="person" label="Akaunti yangu" onClick={() => setOpen('account')} />
      </Header>
      {current
        ? <RideView key={current.id} ride={current} map={map.data} places={places.data} onRide={setRide} onRefresh={ride.refresh} onClose={close} />
        : ride.data === undefined && (!ride.error || shownId)
          ? <Recovering failed={!!ride.error} onRetry={ride.refresh} />
          : <Booking places={places} map={map.data} zones={meta.data?.zones ?? []} zone={slug} onZone={setZone} onRide={(r) => { setShownId(r.id); setRide(r); }} />}
      {open === 'history' && <HistorySheet onClose={() => setOpen(null)} />}
      {open === 'account' && (
        <Sheet title="Akaunti yangu" onClose={() => setOpen(null)}>
          <Rows items={[['Jina', session.me.name], ['Simu', session.me.phoneMasked]]} />
          <Button kind="secondary" icon="help" onClick={() => setOpen('help')}>Msaada na malalamiko</Button>
          <Privacy />
          <SignOut session={session} blocked={!!current && !isTerminal(current.state)} />
        </Sheet>
      )}
      {open === 'help' && <HelpSheet ride={null} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Without a network the phone cannot know how the ride stands, so it says so instead of showing an empty booking form. */
function Recovering({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const [help, setHelp] = useState(false);
  return (
    <main className="page">
      {failed ? <Empty title="Una safari ambayo hatuwezi kuiona sasa"><p>Hakuna mtandao. Safari yako iko salama kwenye seva na itaonekana hapa mtandao ukirudi. Usiombe safari nyingine.</p><Button onClick={onRetry}>Jaribu tena</Button><Button kind="danger" onClick={() => setHelp(true)}>Nahitaji msaada sasa</Button></Empty> : <Skeleton lines={5} />}
      {help && <HelpSheet ride={null} onClose={() => setHelp(false)} />}
    </main>
  );
}

const Privacy = () => (
  <details><summary>Taarifa zako zinatumikaje?</summary><Notice>Namba yako haionyeshwi kwa dereva. Dereva anaona jina lako la kwanza, sehemu ya kukuchukua na maelezo uliyoandika, na maelezo hayo huondoka safari ikiisha. Kuomba nakala, kusahihisha au kufuta taarifa zako, tumia Msaada kisha uchague “Taarifa zangu binafsi”.</Notice></details>
);

function SignOut({ session, blocked }: { session: Signed; blocked: boolean }) {
  const out = useAction(() => session.signOut());
  return <><Button kind="danger" icon="out" busy={out.busy} onClick={() => void out.run()} why={blocked ? 'Maliza au ghairi safari kwanza.' : undefined}>Ondoka kwenye akaunti</Button><ErrorText error={out.error} /></>;
}

function NameForm({ session }: { session: Signed }) {
  const api = useApi();
  const [name, setName] = useState('');
  const save = useAction(() => api.patch<Me>('/me', { name }), { onDone: session.setMe });
  return (
    <main className="login"><form className="login-card" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
      <div><h1>Dereva akuite nani?</h1><p className="muted">Dereva ataona jina la kwanza tu.</p></div>
      <Field label="Jina lako" autoComplete="name" autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      <Button type="submit" busy={save.busy} disabled={name.trim().length < 2}>Endelea</Button><ErrorText error={save.error} />
    </form></main>
  );
}
