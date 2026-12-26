import { useState } from 'react';
import type { Place, Ride, ZoneMap } from '@ride/contracts';
import { CANCEL_REASON_SW, RIDER_CANCEL_REASONS } from '@ride/contracts/labels';
import { VEHICLE_LABEL_SW, formatKm, formatMinutes, formatTime, formatTzs, isTerminal, type RideState } from '@ride/domain';
import {
  Avatar, Button, ChatSheet, CopyButton, ErrorText, HelpSheet, Icon, MapView, Notice, Rows, Sheet, Stops, VehicleArt, useAction, useApi, useOnline, useSecondsLeft, PILOT,
} from '@ride/ui';
import { RideEnd } from './ride-end';

const ORDER: RideState[] = ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED'];
const TITLE: Record<string, string> = { SEARCHING: 'Tunatafuta dereva', ACCEPTED: 'Dereva anakuja', ARRIVED: 'Dereva amefika', IN_PROGRESS: 'Safari inaendelea' };
type Open = 'chat' | 'help' | 'cancel' | 'share' | 'plate' | null;

interface Props { ride: Ride; map?: ZoneMap; places?: Place[]; onRide: (r: Ride) => void; onRefresh: () => Promise<void>; onClose: () => void }
export function RideView({ ride, map, places, onRide, onRefresh, onClose }: Props) {
  const online = useOnline();
  const [open, setOpen] = useState<Open>(null);
  const d = ride.driver;
  const step = ORDER.indexOf(ride.state);
  const position = d?.position;
  const seen = position ? formatTime(position.recordedAt) : null;

  return (
    <main className="trip">
      <section className="panel">
        {isTerminal(ride.state) ? <RideEnd ride={ride} onRide={onRide} onRefresh={onRefresh} onClose={onClose} onHelp={() => setOpen('help')} /> : (
          <>
            <div className="stack">
              <div className="apart"><small>{ride.code} · {VEHICLE_LABEL_SW[ride.vehicleClass]}</small><small>{PILOT ? 'Bure, ni jaribio' : <>{ride.paymentMethod === 'CASH' ? 'Taslimu' : 'Pesa kwa simu'} · {formatTzs(ride.estimatedFareTzs)}</>}</small></div>
              <h1 aria-live="polite">{TITLE[ride.state]}</h1>
              <div className="steps" aria-hidden="true">{ORDER.map((s, i) => <i key={s} className={i < step ? 'past' : i === step ? 'now' : ''} />)}</div>
            </div>

            {ride.state === 'SEARCHING' && <Searching ride={ride} />}
            {d && (
              <>
                <div className="driver">
                  <Avatar name={d.name} />
                  <div className="grow"><b>{d.name}</b><br /><small>{d.rating !== null ? `★ ${d.rating.toFixed(1)} (${d.ratingCount})` : 'Bado hana tathmini'} · {d.colour} {d.model}</small></div>
                  <span className="plate">{d.plate}</span>
                </div>
                {ride.state === 'ACCEPTED' && <p>{d.etaSeconds !== null ? <><b>Anafika ndani ya {formatMinutes(d.etaSeconds).toLowerCase()}.</b> </> : null}<Seen stale={!!position?.stale || !online} at={seen} /></p>}
                {ride.state === 'ARRIVED' && <Notice><b>Hakiki namba {d.plate} kabla ya kupanda.</b> Ikiwa ni sawa, mpe dereva PIN.</Notice>}
                {ride.state === 'IN_PROGRESS' && <p>{d.etaSeconds !== null ? <><b>Mtafika ndani ya {formatMinutes(d.etaSeconds).toLowerCase()}.</b> </> : null}<Seen stale={!!position?.stale || !online} at={seen} /></p>}
                {ride.pin && <div className="pin apart"><div><b>PIN ya safari</b><br /><small>Mpe dereva ukishahakiki chombo tu.</small></div><strong data-testid="trip-pin">{ride.pin}</strong></div>}
                <div className="trio">
                  <button type="button" onClick={() => setOpen('chat')}><Icon name="chat" />Ujumbe{ride.messages.some((m) => !m.mine) ? ` (${ride.messages.filter((m) => !m.mine).length})` : ''}</button>
                  <button type="button" onClick={() => setOpen('share')}><Icon name="share" />Shiriki</button>
                  <button type="button" className="sos" onClick={() => setOpen('help')}><Icon name="alert" />Dharura</button>
                </div>
              </>
            )}
            <Stops from={ride.from.label} to={ride.to.label} />
            <Rows items={[['Umbali na muda', `${formatKm(ride.metres)} · ${formatMinutes(ride.seconds)}`], !!ride.pickupNote && ['Maelezo yako', ride.pickupNote]]} />
            <div className="actions end">
              {d && ride.state !== 'IN_PROGRESS' && <Button kind="secondary" onClick={() => setOpen('plate')}>Namba ya chombo ni tofauti</Button>}
              {ride.state !== 'IN_PROGRESS' ? <Button kind="danger" onClick={() => setOpen('cancel')}>Ghairi safari</Button> : <p className="note">Safari imeanza, kwa hiyo haiwezi kughairiwa hapa. Ukitaka kushuka mapema mwambie dereva, au bonyeza Dharura ukihitaji msaada.</p>}
            </div>
          </>
        )}
      </section>
      <MapView map={map} places={places} from={ride.from} to={ride.to} path={ride.path} driver={position && !isTerminal(ride.state) ? { ...position, stale: position.stale || !online, vehicleClass: ride.vehicleClass } : null} />
      {open === 'chat' && <ChatSheet ride={ride} onRide={onRide} onClose={() => setOpen(null)} />}
      {open === 'help' && <HelpSheet ride={ride} supportPhone={ride.supportPhone} onClose={() => setOpen(null)} />}
      {open === 'share' && <ShareSheet ride={ride} onClose={() => setOpen(null)} />}
      {open === 'cancel' && <CancelSheet ride={ride} onRide={onRide} onClose={() => setOpen(null)} />}
      {open === 'plate' && <PlateSheet ride={ride} onRide={onRide} onClose={() => setOpen(null)} />}
    </main>
  );
}

/** Says how old the last position is instead of pretending that the driver is still moving. */
const Seen = ({ stale, at }: { stale: boolean; at: string | null }) => (at === null ? <span className="muted">Bado hatujapata mahali alipo.</span> : stale ? <span className="error" data-testid="stale-position">Taarifa ya mahali alipo ni ya saa {at}. Hatujapata mpya.</span> : <span className="muted">Alionekana saa {at}.</span>);

function Searching({ ride }: { ride: Ride }) {
  const left = useSecondsLeft(ride.searchExpiresAt);
  return <><div className="row"><VehicleArt kind={ride.vehicleClass} width={78} /><p>Tunawauliza madereva walio karibu na <b>{ride.from.label}</b>. {left > 0 ? `Tutakujibu ndani ya sekunde ${left}.` : 'Tunasubiri jibu la mwisho.'}</p></div><Notice>Ukifunga app, ombi lako linaendelea. Fungua tena uone hali yake.</Notice></>;
}

function CancelSheet({ ride, onRide, onClose }: { ride: Ride; onRide: (r: Ride) => void; onClose: () => void }) {
  const api = useApi();
  const [reason, setReason] = useState<string>('CHANGED_MIND');
  const cancel = useAction((key, why: string) => api.post<Ride>(`/rides/${ride.id}/cancel`, { reason: why }, key), { onDone: (r) => { onRide(r); onClose(); } });
  return (
    <Sheet title="Ughairi safari hii?" onClose={onClose}>
      <p>Hutatozwa. {ride.driver ? `${ride.driver.name} atajulishwa.` : 'Tutaacha kutafuta dereva.'}</p>
      <div className="chips" role="group" aria-label="Sababu">{RIDER_CANCEL_REASONS.filter((r) => r !== 'PLATE_MISMATCH').map((r) => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)}>{CANCEL_REASON_SW[r]}</button>)}</div>
      <Button kind="plain" className="danger-solid" busy={cancel.busy} onClick={() => void cancel.run(reason)}>Ghairi safari</Button>
      <Button kind="secondary" onClick={onClose}>Endelea na safari</Button>
      <ErrorText error={cancel.error} />
    </Sheet>
  );
}

function PlateSheet({ ride, onRide, onClose }: { ride: Ride; onRide: (r: Ride) => void; onClose: () => void }) {
  const api = useApi();
  const cancel = useAction((key) => api.post<Ride>(`/rides/${ride.id}/cancel`, { reason: 'PLATE_MISMATCH' }, key), { onDone: (r) => { onRide(r); onClose(); } });
  return (
    <Sheet title="Usipande chombo hiki" onClose={onClose}>
      <p>Chombo sahihi kina namba <span className="plate">{ride.driver?.plate}</span></p>
      <p>Tutaghairi safari bila gharama, tutafungua taarifa, na chombo kilichosajiliwa hakitapewa safari mpya hadi kikaguliwe.</p>
      <Button kind="plain" className="danger-solid" busy={cancel.busy} onClick={() => void cancel.run()}>Ghairi na utoe taarifa</Button>
      <Button kind="secondary" onClick={onClose}>Namba ni sahihi</Button>
      <ErrorText error={cancel.error} />
    </Sheet>
  );
}

function ShareSheet({ ride, onClose }: { ride: Ride; onClose: () => void }) {
  const api = useApi();
  const [link, setLink] = useState<{ url: string; until: string } | null>(null);
  const [stopped, setStopped] = useState(false);
  const make = useAction(() => api.post<{ token: string; expiresAt: string }>(`/rides/${ride.id}/share`), { onDone: (r) => { setStopped(false); setLink({ url: `${location.origin}${import.meta.env.BASE_URL}#/shiriki/${r.token}`, until: formatTime(r.expiresAt) }); } });
  const revoke = useAction(() => api.post(`/rides/${ride.id}/share/revoke`), { onDone: () => { setLink(null); setStopped(true); } });
  return (
    <Sheet title="Shiriki safari" onClose={onClose}>
      <p>Mtu mwenye kiungo ataona jina la kwanza la dereva, namba ya chombo, eneo na mahali chombo kilipo. Hataona namba za simu, bei wala PIN.</p>
      {stopped && <Notice tone="good">Kiungo kimezimwa. Aliyekuwa nacho hataona safari tena.</Notice>}
      {link ? (
        <>
          <div className="field"><label htmlFor="share-link">Kiungo, kinaisha saa {link.until}</label><input id="share-link" readOnly value={link.url} onFocus={(e) => e.target.select()} /></div>
          <CopyButton text={link.url} label="Nakili kiungo" />
          {'share' in navigator && <Button icon="share" onClick={() => void navigator.share({ title: 'Safari yangu', url: link.url }).catch(() => { /* the person closed the share menu */ })}>Tuma kwa mtu unayemwamini</Button>}
        </>
      ) : <Button icon="share" busy={make.busy} onClick={() => void make.run()}>Tengeneza kiungo</Button>}
      <Button kind="danger" busy={revoke.busy} onClick={() => void revoke.run()}>Zima viungo vyote vya safari hii</Button>
      <ErrorText error={make.error ?? revoke.error} />
    </Sheet>
  );
}
