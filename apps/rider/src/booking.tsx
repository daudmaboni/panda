import { useEffect, useRef, useState } from 'react';
import type { Place, Quote, Ride, ZoneMap } from '@ride/contracts';
import { CLASS_CAPACITY, VEHICLE_CLASSES, VEHICLE_LABEL_SW, formatKm, formatMinutes, formatTzs, type LatLng, type VehicleClass } from '@ride/domain';
import {
  ApiError, Button, ErrorText, IconButton, Loaded, MapView, Notice, PILOT, Rows, Select, Sheet, Stepper, Stops, VehicleArt, useAction, useApi, useOnline, useResource, useSecondsLeft, useStored,
} from '@ride/ui';
import { PlaceSheet, type Stop } from './place-sheet';

interface Draft { from: Stop | null; to: Stop | null; seats: number; cls: VehicleClass; method: 'CASH' | 'MOBILE'; note: string }
const EMPTY: Draft = { from: null, to: null, seats: 1, cls: 'BODA', method: 'CASH', note: '' };
const METHODS = [['CASH', 'Taslimu'], ['MOBILE', 'Pesa kwa simu']] as const;
type Quotes = Partial<Record<VehicleClass, Quote | ApiError>>;

const toInput = (s: Stop) => (s.placeId ? { placeId: s.placeId } : { lat: s.lat, lng: s.lng });
const same = (a: Stop, b: Stop) => (a.placeId && a.placeId === b.placeId) || (Math.abs(a.lat - b.lat) < 0.0003 && Math.abs(a.lng - b.lng) < 0.0003);

interface Props { places: ReturnType<typeof useResource<Place[]>>; map?: ZoneMap; zones: { slug: string; name: string }[]; zone: string | null; onZone: (z: string) => void; onRide: (r: Ride) => void }
export function Booking({ places, map, zones, zone, onZone, onRide }: Props) {
  const api = useApi();
  const online = useOnline();
  const [draft, setDraft] = useStored<Draft>('rider:draft', EMPTY);
  const [choosing, setChoosing] = useState<'from' | 'to' | null>(null);
  const [pinning, setPinning] = useState<{ which: 'from' | 'to'; at: LatLng | null } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const { from, to, seats } = draft;
  const cls: VehicleClass = seats > CLASS_CAPACITY.BODA ? 'BAJAJI' : draft.cls;
  const clash = !!from && !!to && same(from, to);

  // One price per class. The server decides every one of them.
  const key = from && to && !clash ? `quotes:${JSON.stringify([toInput(from), toInput(to), seats])}` : null;
  const quotes = useResource<Quotes>(key, async () => {
    const fits = VEHICLE_CLASSES.filter((c) => seats <= CLASS_CAPACITY[c]);
    const got = await Promise.all(fits.map((vehicleClass) => api.post<Quote>('/quotes', { from: toInput(from!), to: toInput(to!), vehicleClass, seats }).catch((e: unknown) => {
      if (e instanceof ApiError && !e.lost) return e;
      throw e;
    })));
    return Object.fromEntries(fits.map((c, i) => [c, got[i]]));
  }, 240_000);
  const picked = quotes.data?.[cls];
  const quote = picked && !(picked instanceof ApiError) ? picked : null;
  const refused = Object.values(quotes.data ?? {}).find((q): q is ApiError => q instanceof ApiError);

  const setStop = (which: 'from' | 'to', s: Stop) => { patch({ [which]: s }); setChoosing(null); setPinning(null); };
  const why = !from || !to ? 'Chagua unakotoka na unakoenda.' : clash ? 'Unakotoka na unakoenda ni sehemu ileile. Badilisha moja.' : !online && !quote ? 'Hakuna mtandao. Safari uliyoandaa imebaki kwenye simu.' : refused && !quote ? refused.message : undefined;

  return (
    <main className={`trip${pinning ? ' picking' : ''}`}>
      <section className="panel">
        {pinning ? (
          <>
            <div><h1>{pinning.which === 'from' ? 'Weka pini unakotoka' : 'Weka pini unakoenda'}</h1><p className="muted">Gusa ramani karibu na barabara. Unaweza pia kutumia mishale ya kibodi.</p></div>
            <div className="actions end">
              <Button onClick={() => setStop(pinning.which, { ...pinning.at!, label: 'Pini kwenye ramani' })} why={pinning.at ? undefined : 'Gusa ramani kwanza.'}>Tumia sehemu hii</Button>
              <Button kind="secondary" onClick={() => { setChoosing(pinning.which); setPinning(null); }}>Rudi kwenye orodha</Button>
            </div>
          </>
        ) : (
          <>
            <div className="apart"><h1>Unaenda wapi?</h1></div>
            {zones.length > 1 && <Select label="Mji" value={zone ?? ''} onChange={(e) => { onZone(e.target.value); setDraft(EMPTY); }} options={zones.map((z) => [z.slug, z.name] as const)} />}
            <div className="route-box">
              <div className="track" aria-hidden="true"><i className="dot" /><i className="dot to" /></div>
              <div>
                {(['from', 'to'] as const).map((w) => (
                  <button key={w} type="button" className={`stop${draft[w] ? '' : ' unset'}`} onClick={() => setChoosing(w)}><small>{w === 'from' ? 'Ninatoka' : 'Ninaenda'}</small><b>{draft[w]?.label ?? (w === 'from' ? 'Chagua mahali ulipo' : 'Chagua unakoenda')}</b></button>
                ))}
              </div>
              <IconButton name="swap" label="Geuza unakotoka na unakoenda" disabled={!from && !to} onClick={() => patch({ from: to, to: from })} />
            </div>
            <div className="apart"><h3 id="seats">Idadi ya abiria</h3><Stepper value={seats} min={1} max={CLASS_CAPACITY.BAJAJI} onChange={(n) => patch({ seats: n })} less="Punguza abiria" more="Ongeza abiria" /></div>
            <div className="vehicles" role="radiogroup" aria-label="Aina ya usafiri">
              {VEHICLE_CLASSES.map((c) => {
                const q = quotes.data?.[c];
                const over = seats > CLASS_CAPACITY[c];
                const ok = q && !(q instanceof ApiError) ? q : null;
                return (
                  <button key={c} type="button" role="radio" aria-checked={cls === c} className="vehicle" disabled={over} onClick={() => patch({ cls: c })}>
                    <VehicleArt kind={c} />
                    <span><strong>{VEHICLE_LABEL_SW[c]}</strong><small>{over ? 'Hubeba abiria 1 tu' : c === 'BODA' ? 'Abiria 1' : 'Abiria 1 hadi 3'}{ok && (ok.pickupEtaSeconds !== null ? ` · afika ${formatMinutes(ok.pickupEtaSeconds).toLowerCase()}` : ' · hakuna aliye karibu sasa')}</small></span>
                    <span className="price">{over ? '' : ok ? formatTzs(ok.totalTzs) : key && !quotes.error ? (q ? 'Haipo' : '…') : ''}</span>
                  </button>
                );
              })}
            </div>
            {refused && <ErrorText error={refused} />}
            {quotes.error && !quotes.data && <Notice tone="warn">{quotes.error.message} <button type="button" className="link" onClick={() => void quotes.refresh()}>Jaribu tena</button></Notice>}
            {places.error && !places.data && <Loaded of={places}>{() => null}</Loaded>}
            <div className="actions end"><Button disabled={!quote} why={why} onClick={() => setConfirming(true)}>{quote ? PILOT ? 'Endelea' : `Endelea · ${formatTzs(quote.totalTzs)}` : 'Endelea'}</Button></div>
          </>
        )}
      </section>
      <MapView map={map} places={places.data} from={from} to={to} path={quote?.path} picking={pinning ? { at: pinning.at, onMove: (at) => setPinning((p) => p && { ...p, at }) } : undefined} />
      {choosing && <PlaceSheet which={choosing} places={places} onPick={(s) => setStop(choosing, s)} onPin={() => { setPinning({ which: choosing, at: draft[choosing] }); setChoosing(null); }} onClose={() => setChoosing(null)} />}
      {confirming && quote && <Confirm quote={quote} draft={draft} patch={patch} onNewQuote={quotes.refresh} onClose={() => setConfirming(false)} onRide={(r) => { setDraft({ ...draft, to: null, note: '' }); onRide(r); }} />}
    </main>
  );
}

interface ConfirmProps { quote: Quote; draft: Draft; patch: (p: Partial<Draft>) => void; onNewQuote: () => Promise<void>; onClose: () => void; onRide: (r: Ride) => void }
function Confirm({ quote, draft, patch, onNewQuote, onClose, onRide }: ConfirmProps) {
  const api = useApi();
  // The price that was agreed to stays fixed here, even if a newer one arrives in the background.
  const [agreed, setAgreed] = useState(quote);
  const left = useSecondsLeft(agreed.expiresAt);
  const [renewed, setRenewed] = useState<{ old: number } | null>(null);
  const [stale, setStale] = useState(false);
  const expired = left <= 0 || stale;
  useEffect(() => {
    if (!expired || quote.quoteId === agreed.quoteId) return;
    setRenewed({ old: agreed.totalTzs }); setAgreed(quote); setStale(false);
  }, [expired, quote, agreed]);

  // The quote id is the key: pressing again, or trying again after a lost answer, can never create a second ride.
  // What was sent first is sent again unchanged, whatever is typed while waiting.
  const sent = useRef<object | null>(null);
  const ask = useAction(() => {
    sent.current ??= { quoteId: agreed.quoteId, paymentMethod: PILOT ? 'CASH' : draft.method, ...(draft.note.trim() ? { pickupNote: draft.note.trim() } : {}) };
    return api.post<Ride>('/rides', sent.current, `ride-${agreed.quoteId}`);
  }, {
    onDone: onRide,
    onError: (e) => { if (!e.lost) sent.current = null; if (e.code === 'QUOTE_EXPIRED') { setStale(true); void onNewQuote(); } },
  });
  const renew = useAction(onNewQuote);
  const again = useRef(ask.run);
  again.current = ask.run;
  const unsure = !!ask.error?.lost;
  useEffect(() => {
    if (!unsure) return;
    const t = setTimeout(() => void again.current(), 3000);
    return () => clearTimeout(t);
  }, [unsure, ask.error]);

  const b = agreed.breakdown;
  return (
    <Sheet title="Thibitisha safari" onClose={onClose}>
      <Stops from={agreed.from.label} to={agreed.to.label} />
      <div className="apart"><span className="row"><VehicleArt kind={agreed.vehicleClass} width={54} /><span><b>{VEHICLE_LABEL_SW[agreed.vehicleClass]}</b><br /><small>Abiria {agreed.seats} · {formatKm(agreed.metres)} · {formatMinutes(agreed.seconds)}</small></span></span><span className="big">{PILOT ? 'Bure' : formatTzs(agreed.totalTzs)}</span></div>
      {PILOT && <Notice tone="good"><b>Hili ni jaribio, kwa hiyo usilipe.</b> Safari ya kulipia ingekuwa {formatTzs(agreed.totalTzs)}.</Notice>}
      {!PILOT && <><details><summary>Bei imehesabiwaje?</summary>
        <Rows items={b.shortTrip ? [['Safari fupi hadi km 1', formatTzs(b.totalTzs)]] : [['Nauli ya kuanzia', formatTzs(b.baseTzs)], ['Umbali', formatTzs(b.distanceTzs)], ['Muda', formatTzs(b.timeTzs)], b.minimumApplied && ['Kiwango cha chini', formatTzs(b.totalTzs)]]} />
        <p className="muted">Nauli ya mwisho haitazidi bei hii. Ukishuka mapema itahesabiwa upya.</p>
      </details>
      <div className="stack"><h3>Utalipa kwa njia gani?</h3><div className="segmented" role="group" aria-label="Malipo">{METHODS.map(([v, t]) => <button key={v} type="button" aria-pressed={draft.method === v} onClick={() => patch({ method: v })}>{t}</button>)}</div></div></>}
      <div className="field"><label htmlFor="note">Maelezo kwa dereva, si lazima</label><input id="note" maxLength={140} placeholder="Kwa mfano: geti la pili" value={draft.note} onChange={(e) => patch({ note: e.target.value })} /></div>
      {renewed && !expired && <Notice tone="warn">Bei ya awali iliisha muda. {renewed.old === agreed.totalTzs ? `Bei mpya ni ileile, ${formatTzs(agreed.totalTzs)}.` : `Bei mpya ni ${formatTzs(agreed.totalTzs)} badala ya ${formatTzs(renewed.old)}.`} Thibitisha tena.</Notice>}
      {expired ? (
        <><Notice tone="warn">Bei hii imeisha muda. Omba bei mpya kisha uithibitishe.</Notice><Button busy={renew.busy} onClick={() => void renew.run()}>Pata bei mpya</Button></>
      ) : (
        <><Button busy={ask.busy || unsure} onClick={() => void ask.run()}>{unsure ? 'Tunahakiki ombi lako' : `Omba ${VEHICLE_LABEL_SW[agreed.vehicleClass].toLowerCase()}${PILOT ? '' : ` · ${formatTzs(agreed.totalTzs)}`}`}</Button>
          {unsure ? <Notice tone="warn">Mtandao umekatika kabla ya jibu kufika. Tunajaribu tena kwa ombi lilelile, kwa hiyo hakutakuwa na safari mbili.</Notice> : <p className="note">Bei hii inadumu kwa {left >= 60 ? `dakika ${Math.ceil(left / 60)}` : `sekunde ${left}`} zaidi. Hutozwi ukighairi kabla ya safari kuanza.</p>}</>
      )}
      {!unsure && ask.error?.code !== 'QUOTE_EXPIRED' && <ErrorText error={ask.error ?? renew.error} />}
    </Sheet>
  );
}
