import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DriverState, Offer, Place, Ride, ZoneMap } from '@ride/contracts';
import { CANCEL_REASON_SW, DRIVER_CANCEL_REASONS } from '@ride/contracts/labels';
import { VEHICLE_LABEL_SW, formatKm, formatMinutes, formatTime, formatTzs } from '@ride/domain';
import {
  Badge, Button, ChatSheet, PILOT, ErrorText, Field, HelpSheet, Icon, MapView, Notice, Rows, Select, Sheet, Stars, Stops, VehicleArt, useAction, useApi, useOnline, useResource, useSecondsLeft, useStored, useToast,
} from '@ride/ui';
import type { Gps } from './gps';
import type { Pending } from './pending';

interface Props {
  state: DriverState; gps: Gps; actions: Pending; map?: ZoneMap; places?: Place[]; finished: Ride | null; onCloseFinished: () => void; onState: (s: DriverState) => void; onRefresh: () => Promise<void>; demoTools: ReactNode;
}
export function WorkPage(p: Props) {
  const { state: s, gps, actions, finished } = p;
  const online = useOnline();
  const at = gps.at ?? s.gps;
  const ride = s.ride;
  const cls = ride?.vehicleClass ?? s.vehicles.find((v) => v.id === s.onlineVehicleId)?.vehicleClass ?? s.vehicles[0]?.vehicleClass ?? 'BODA';
  return (
    <main className="trip">
      <section className="panel">
        {actions.pending && <Notice tone="warn"><b>“{actions.pending.label}” bado haijafika kwenye seva.</b> Ulibonyeza saa {formatTime(actions.pending.at)}. Imehifadhiwa kwenye simu na itatumwa yenyewe mtandao ukirudi. Usibonyeze tena.</Notice>}
        {ride ? <Trip key={ride.id} {...p} ride={ride} /> : finished ? <Done ride={finished} onClose={p.onCloseFinished} /> : <Duty {...p} />}
        {gps.waiting > 1 && !online && <p className="note" data-testid="gps-waiting">Nafasi {gps.waiting} za GPS zinasubiri mtandao.</p>}
      </section>
      <MapView map={p.map} places={p.places} from={ride?.from} to={ride?.to} path={ride?.path} driver={at ? { ...at, stale: !gps.at && !!s.gps?.stale, vehicleClass: cls } : null} />
    </main>
  );
}

function Duty({ state: s, gps, onState, onRefresh }: Props) {
  const api = useApi();
  const online = useOnline();
  const [vehicle, setVehicle] = useStored('driver:vehicle', '');
  const chosen = s.vehicles.find((v) => v.id === (s.onlineVehicleId ?? vehicle)) ?? s.vehicles.find((v) => v.status === 'APPROVED') ?? s.vehicles[0];
  const toggle = useAction(async (key, on: boolean) => {
    // Going on duty needs a position the server has seen a moment ago.
    if (on) await gps.report();
    return api.post<DriverState>('/driver/availability', on ? { online: true, vehicleId: chosen!.id } : { online: false }, key);
  }, { onDone: onState, onError: () => void onRefresh() });
  const blocked = !s.online && s.blockers.length > 0;
  return (
    <>
      <button type="button" role="switch" aria-checked={s.online} className={`toggle${s.online ? ' on' : ''}`} disabled={blocked || toggle.busy || (!online && !s.online)} onClick={() => void toggle.run(!s.online)}>
        <span><strong>{s.online ? 'Napatikana' : 'Sipatikani'}</strong><small>{toggle.busy ? 'Inahakiki GPS na akaunti' : s.online ? `Uko hewani tangu saa ${formatTime(s.onlineSince!)}` : 'Bonyeza uanze kupokea safari'}</small></span><i aria-hidden="true" />
      </button>
      <ErrorText error={toggle.error} />
      {blocked && <Notice tone="warn"><b>Huwezi kupokea safari sasa.</b><ul>{s.blockers.map((b) => <li key={b}>{b}</li>)}</ul></Notice>}
      {s.vehicles.length > 1 && !s.online && <Select label="Chombo cha leo" value={chosen?.id} onChange={(e) => setVehicle(e.target.value)} options={s.vehicles.map((v) => [v.id, `${v.plate} · ${VEHICLE_LABEL_SW[v.vehicleClass]}`] as const)} />}
      {s.online && !online && <Notice tone="bad">Hakuna mtandao. Huwezi kupata ombi jipya hadi urudi.</Notice>}
      {s.online && gps.error && <Notice tone="bad">{gps.error}</Notice>}
      {s.offers.map((o) => <OfferCard key={o.id} offer={o} onRefresh={onRefresh} />)}
      {s.online && !s.offers.length && <div className="empty">{chosen && <VehicleArt kind={chosen.vehicleClass} width={96} />}<h3>Unasubiri ombi</h3><p>Ombi likija litaonekana hapa. Weka app hii wazi, kwani toleo hili la majaribio halifuatilii eneo simu ikifungwa.</p></div>}
      <div className="tiles end">
        <div><small>Safari za leo</small><div className="big">{s.today.trips}</div></div>
        {!PILOT && <><div><small>Sehemu yako leo</small><div className="big">{formatTzs(s.today.driverShareTzs)}</div></div>
        <div><small>Kamisheni unayodaiwa</small><div className="big">{formatTzs(s.today.commissionDebtTzs)}</div></div></>}
      </div>
    </>
  );
}

function OfferCard({ offer: o, onRefresh }: { offer: Offer; onRefresh: () => Promise<void> }) {
  const api = useApi();
  const toast = useToast();
  const left = useSecondsLeft(o.expiresAt);
  const total = useRef(Math.max(left, 1));
  const done = () => void onRefresh();
  // An offer lives for seconds, so it is never queued for later: without an answer the driver is told to look again.
  const accept = useAction((key) => api.post<Ride>(`/offers/${o.id}/accept`, {}, key), { onDone: done, onError: (e) => { toast(e.message, { bad: true }); done(); } });
  const decline = useAction((key) => api.post(`/offers/${o.id}/decline`, {}, key), { onDone: done, onError: done });
  return (
    <article className="offer" aria-label="Ombi jipya">
      <div className="apart"><h2>Ombi jipya</h2><b className="nums" role="timer">Sekunde {left}</b></div>
      <div className="countdown" aria-hidden="true"><i style={{ width: `${Math.min(100, (left / total.current) * 100)}%` }} /></div>
      <Stops from={o.fromArea} to={o.toArea} />
      <Rows items={[['Kumfuata abiria', `${formatKm(o.pickupMetres)} · ${formatMinutes(o.pickupSeconds)}`], ['Safari', `${formatKm(o.metres)} · ${formatMinutes(o.seconds)}`], ['Abiria', o.seats], ['Malipo', PILOT ? 'Bure, usimtoze abiria' : o.paymentMethod === 'CASH' ? 'Taslimu' : 'Pesa kwa simu']]} />
      {!PILOT && <div className="rows total"><div><dt>Nauli</dt><dd>{formatTzs(o.fareTzs)}</dd></div><div><dt>Kamisheni</dt><dd>−{formatTzs(o.commissionTzs)}</dd></div><div><dt>Sehemu yako</dt><dd>{formatTzs(o.driverShareTzs)}</dd></div></div>}
      <div className="two"><Button kind="secondary" busy={decline.busy} disabled={accept.busy} onClick={() => void decline.run()}>Kataa</Button><Button busy={accept.busy} disabled={left <= 0 || decline.busy} onClick={() => void accept.run()}>{left > 0 ? 'Kubali safari' : 'Muda umeisha'}</Button></div>
    </article>
  );
}

const TITLE: Record<string, string> = { ACCEPTED: 'Mfuate abiria', ARRIVED: 'Hakiki PIN', IN_PROGRESS: 'Safari inaendelea', COMPLETED: 'Pokea malipo' };
type Open = 'chat' | 'help' | 'cancel' | 'early' | null;
function Trip({ ride: r, gps, actions, demoTools, onRefresh }: Props & { ride: Ride }) {
  const [open, setOpen] = useState<Open>(null);
  const wait = actions.pending ? 'Subiri hatua iliyotangulia ifike kwenye seva.' : undefined;
  const act = (label: string, step: string, body: object = {}) => void actions.perform(label, `/rides/${r.id}/${step}`, body);
  const paying = r.state === 'COMPLETED';
  return (
    <>
      <div className="stack"><div className="apart"><small>{r.code} · Abiria {r.seats}</small><small>{PILOT ? 'Bure, usimtoze abiria' : r.paymentMethod === 'CASH' ? 'Taslimu' : 'Pesa kwa simu'}</small></div><h1 aria-live="polite">{TITLE[r.state]}</h1></div>
      {!paying && <Stops from={r.from.label} to={r.to.label} />}
      {(r.state === 'ACCEPTED' || r.state === 'ARRIVED') && <Notice><b>{r.rider!.name}</b>{r.pickupNote ? <>: “{r.pickupNote}”</> : ' hajaandika maelezo ya ziada.'}</Notice>}
      {!paying && demoTools}
      {gps.error && !paying && <Notice tone="bad">{gps.error}</Notice>}

      {r.state === 'ACCEPTED' && <Button busy={actions.busy} why={wait} onClick={() => act('Nimefika', 'arrive', { expectedVersion: r.version })}>Nimefika</Button>}
      {r.state === 'ARRIVED' && <PinForm ride={r} busy={actions.busy} wait={wait} onPin={(pin) => act('Anza safari', 'start', { pin })} />}
      {r.state === 'IN_PROGRESS' && <><Button busy={actions.busy} why={wait} onClick={() => act('Maliza safari', 'complete')}>Tumefika, maliza safari</Button><Button kind="secondary" disabled={!!wait || actions.busy} onClick={() => setOpen('early')}>Safari inaishia hapa mapema</Button></>}
      {paying && <Cash ride={r} busy={actions.busy} wait={wait} onConfirm={(receivedTzs) => act('Thibitisha taslimu', 'cash-confirm', { receivedTzs })} />}

      {!PILOT && !paying && r.driverShareTzs !== null && <Rows items={[['Nauli', formatTzs(r.estimatedFareTzs)], [`Kamisheni ${(r.commissionBps ?? 0) / 100}%`, formatTzs(r.commissionTzs ?? 0)], ['Sehemu yako', formatTzs(r.driverShareTzs)]]} />}
      <div className="trio end">
        <button type="button" disabled={paying} onClick={() => setOpen('chat')}><Icon name="chat" />Ujumbe{r.messages.some((m) => !m.mine) ? ` (${r.messages.filter((m) => !m.mine).length})` : ''}</button>
        <button type="button" disabled={r.state === 'IN_PROGRESS' || paying} title={r.state === 'IN_PROGRESS' ? 'Safari iliyoanza haighairiwi' : undefined} onClick={() => setOpen('cancel')}><Icon name="close" />Ghairi</button>
        <button type="button" className="sos" onClick={() => setOpen('help')}><Icon name="alert" />{paying ? 'Msaada' : 'Dharura'}</button>
      </div>
      {open === 'chat' && <ChatSheet ride={r} onRide={() => void onRefresh()} onClose={() => setOpen(null)} />}
      {open === 'help' && <HelpSheet ride={r} supportPhone={r.supportPhone} start="PAYMENT" onClose={() => setOpen(null)} />}
      {open === 'cancel' && <Cancel onClose={() => setOpen(null)} onPick={(reason) => { act('Ghairi safari', 'cancel', { reason }); setOpen(null); }} name={r.rider?.name ?? 'Abiria'} />}
      {open === 'early' && (
        <Sheet title="Kwa nini safari inaishia hapa?" onClose={() => setOpen(null)}>
          <Button onClick={() => { act('Maliza mapema', 'complete', { endReason: 'RIDER_REQUEST' }); setOpen(null); }}>Abiria ameomba kushuka hapa</Button>
          {!PILOT && <p className="muted">Seva itahesabu nauli kwa umbali uliopimwa na GPS.</p>}
          <Button kind="danger" onClick={() => { act('Maliza kwa usalama', 'complete', { endReason: 'SAFETY' }); setOpen(null); }}>Kuna tatizo la usalama au chombo</Button>
          {!PILOT && <p className="muted">Nauli itaamuliwa na mhasibu. Usipokee fedha kwanza.</p>}
        </Sheet>
      )}
    </>
  );
}

function PinForm({ ride, busy, wait, onPin }: { ride: Ride; busy: boolean; wait?: string; onPin: (pin: string) => void }) {
  const [pin, setPin] = useState('');
  const wasBusy = useRef(false);
  // A refused PIN is cleared, so the next try starts empty.
  useEffect(() => { if (wasBusy.current && !busy) setPin(''); wasBusy.current = busy; }, [busy]);
  if (ride.pinLocked) return <Notice tone="bad"><b>PIN imefungwa baada ya kukosewa mara nyingi.</b> Mhudumu amejulishwa. Subiri aifungue, kisha muulize abiria tena.</Notice>;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (pin.length === 4) onPin(pin); }}>
      <Field label="PIN ya abiria" className="code" inputMode="numeric" autoComplete="off" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} hint="Muulize abiria. App yako haiwezi kuionyesha." />
      <Button type="submit" busy={busy} disabled={pin.length !== 4} why={wait}>Anza safari</Button>
    </form>
  );
}

function Cash({ ride, busy, wait, onConfirm }: { ride: Ride; busy: boolean; wait?: string; onConfirm: (n: number) => void }) {
  const fare = ride.finalFareTzs!;
  const [other, setOther] = useState(false);
  const [amount, setAmount] = useState('');
  const n = Number(amount);
  return (
    <>
      <div className="stack"><span className="big" data-testid="cash-due">{formatTzs(fare)}</span><Rows items={[['Kamisheni utakayodaiwa', formatTzs(ride.commissionTzs ?? 0)], ['Sehemu yako', formatTzs(ride.driverShareTzs ?? 0)]]} /></div>
      {!other ? (
        <div className="actions"><Button busy={busy} why={wait} onClick={() => onConfirm(fare)}>Nimepokea {formatTzs(fare)}</Button><Button kind="secondary" onClick={() => setOther(true)}>Nimepokea kiasi tofauti</Button></div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); onConfirm(n); }}>
          <Field label="Umepokea shilingi ngapi?" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} hint="Kiasi tofauti kitafungua uchunguzi wa malipo. Andika 0 kama hujalipwa." />
          <Button type="submit" busy={busy} disabled={amount === ''} why={wait}>Tuma kwa mhasibu</Button><Button kind="plain" onClick={() => setOther(false)}>Rudi</Button>
        </form>
      )}
    </>
  );
}

function Cancel({ name, onPick, onClose }: { name: string; onPick: (reason: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState<string>('RIDER_ABSENT');
  return (
    <Sheet title="Ughairi safari hii?" onClose={onClose}>
      <p>{name} atajulishwa na hatatozwa.</p>
      <div className="chips" role="group" aria-label="Sababu">{DRIVER_CANCEL_REASONS.map((r) => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)}>{CANCEL_REASON_SW[r]}</button>)}</div>
      <Button kind="plain" className="danger-solid" onClick={() => onPick(reason)}>Ghairi safari</Button><Button kind="secondary" onClick={onClose}>Endelea na safari</Button>
    </Sheet>
  );
}

function Done({ ride, onClose }: { ride: Ride; onClose: () => void }) {
  const api = useApi();
  const now = useResource(`ride:${ride.id}`, () => api.get<Ride>(`/rides/${ride.id}`), 5000);
  const r = now.data ?? ride;
  const [stars, setStars] = useState(0);
  const rate = useAction((key, n: number) => api.post<Ride>(`/rides/${ride.id}/rating`, { stars: n }, key), { onDone: now.set });
  const p = r.payment;
  return (
    <>
      <div className="stack"><small>{r.code}</small><h1>Safari imekamilika</h1></div>
      {p?.status === 'WAIVED' ? <Notice tone="good"><b>Safari ya jaribio ni bure.</b> Usipokee pesa kwa abiria.</Notice> : r.fareStatus === 'REVIEW' ? <Notice tone="warn"><b>Nauli inahakikiwa.</b> GPS haikutosha kupima safari au ilikatishwa kwa usalama. Usipokee fedha hadi mhasibu athibitishe.</Notice> : (
        <><div className="apart"><span className="big">{formatTzs(r.finalFareTzs ?? 0)}</span>{p && <Badge tone={p.status === 'PAID' ? 'good' : p.status === 'DISPUTED' ? 'bad' : 'warn'}>{p.status === 'PAID' ? 'Imelipwa' : p.status === 'DISPUTED' ? 'Inachunguzwa' : p.method === 'MOBILE' ? 'Inasubiri malipo ya simu' : 'Inasubiri'}</Badge>}</div>
          <Rows items={[['Kamisheni', formatTzs(r.commissionTzs ?? 0)], ['Sehemu yako', formatTzs(r.driverShareTzs ?? 0)]]} /></>
      )}
      <div className="stack"><h3>{r.myRating ? 'Asante kwa tathmini yako.' : `${r.rider?.name ?? 'Abiria'} alikuwaje?`}</h3><Stars value={r.myRating ?? stars} disabled={!!r.myRating || rate.busy} onPick={(n) => { setStars(n); void rate.run(n); }} /><ErrorText error={rate.error} /></div>
      <div className="actions end"><Button onClick={onClose}>Rudi kazini</Button></div>
    </>
  );
}
