import { Suspense, useState } from 'react';
import type { Quote, Receipt, Ride } from '@ride/contracts';
import { CANCEL_REASON_SW } from '@ride/contracts/labels';
import { VEHICLE_LABEL_SW, formatDateTime, formatKm, formatMinutes, formatTzs } from '@ride/domain';
import { Badge, Button, DemoPay, ErrorText, Loaded, Notice, Rows, Stars, Stops, useAction, useApi, useResource } from '@ride/ui';

export const PAYMENT = {
  PENDING: { label: 'Malipo yanasubiri', tone: 'warn' }, PAID: { label: 'Imelipwa', tone: 'good' }, DISPUTED: { label: 'Malipo yanachunguzwa', tone: 'bad' }, WAIVED: { label: 'Bure, usilipe', tone: 'good' },
} as const;

interface Props { ride: Ride; onRide: (r: Ride) => void; onRefresh: () => Promise<void>; onClose: () => void; onHelp: () => void }
export function RideEnd({ ride, onRide, onRefresh, onClose, onHelp }: Props) {
  if (ride.state === 'NO_DRIVER') return <NoDriver ride={ride} onRide={onRide} onClose={onClose} />;
  if (ride.state === 'CANCELLED') {
    const by = ride.closedBy === 'RIDER' ? 'Umeghairi safari hii.' : ride.closedBy === 'DRIVER' ? `Dereva ameghairi: ${(CANCEL_REASON_SW[ride.closeReason ?? ''] ?? 'sababu nyingine').toLowerCase()}.` : 'Mhudumu ameghairi safari hii.';
    return (
      <>
        <div className="stack"><small>{ride.code}</small><h1>Safari imeghairiwa</h1><p>{by} <b>Hujatozwa.</b></p></div>
        <Stops from={ride.from.label} to={ride.to.label} />
        {ride.closeReason === 'PLATE_MISMATCH' && <Notice tone="good">Taarifa yako imefika kwa mhudumu na chombo kimesimamishwa hadi kikaguliwe.</Notice>}
        <div className="actions end"><Button onClick={onClose}>Omba safari nyingine</Button><Button kind="secondary" onClick={onHelp}>Toa taarifa</Button></div>
      </>
    );
  }
  return <Finished ride={ride} onRide={onRide} onRefresh={onRefresh} onClose={onClose} onHelp={onHelp} />;
}

function NoDriver({ ride, onRide, onClose }: { ride: Ride; onRide: (r: Ride) => void; onClose: () => void }) {
  const api = useApi();
  const other = ride.vehicleClass === 'BODA' ? 'BAJAJI' as const : ride.seats === 1 ? 'BODA' as const : null;
  const [offer, setOffer] = useState<Quote | null>(null);
  // A closed request is never reopened: trying again means a new price and a new confirmation.
  const price = useAction((_key, vehicleClass: Ride['vehicleClass']) => api.post<Quote>('/quotes', { from: { lat: ride.from.lat, lng: ride.from.lng }, to: { lat: ride.to.lat, lng: ride.to.lng }, vehicleClass, seats: ride.seats }), { onDone: setOffer });
  const ask = useAction((_key, q: Quote) => api.post<Ride>('/rides', { quoteId: q.quoteId, paymentMethod: ride.paymentMethod, ...(ride.pickupNote ? { pickupNote: ride.pickupNote } : {}) }, `ride-${q.quoteId}`), { onDone: onRide, onError: (e) => { if (e.code === 'QUOTE_EXPIRED') setOffer(null); } });
  return (
    <>
      <div className="stack"><small>{ride.code}</small><h1>Hatukupata {VEHICLE_LABEL_SW[ride.vehicleClass].toLowerCase()} karibu na ulipo</h1><p>Hujatozwa. Unaweza kujaribu tena.</p></div>
      <Stops from={ride.from.label} to={ride.to.label} />
      {offer && <Notice><b>{VEHICLE_LABEL_SW[offer.vehicleClass]} · {formatTzs(offer.totalTzs)}</b><br />{offer.pickupEtaSeconds !== null ? `Aliye karibu anaweza kufika ndani ya ${formatMinutes(offer.pickupEtaSeconds).toLowerCase()}.` : 'Kwa sasa hatuoni aliye karibu, lakini anaweza kuingia hewani muda wowote.'}</Notice>}
      <div className="actions end">
        {offer ? <Button busy={ask.busy} onClick={() => void ask.run(offer)}>Omba {VEHICLE_LABEL_SW[offer.vehicleClass].toLowerCase()} · {formatTzs(offer.totalTzs)}</Button>
          : <Button busy={price.busy} onClick={() => void price.run(ride.vehicleClass)}>Jaribu tena</Button>}
        {other && offer?.vehicleClass !== other && <Button kind="secondary" busy={price.busy} onClick={() => void price.run(other)}>Angalia bei ya {VEHICLE_LABEL_SW[other].toLowerCase()}</Button>}
        <Button kind="plain" onClick={onClose}>Badili maeneo</Button>
        <ErrorText error={ask.error ?? price.error} />
      </div>
    </>
  );
}

function Finished({ ride, onRide, onRefresh, onClose, onHelp }: Props) {
  const api = useApi();
  const p = ride.payment;
  const receipt = useResource(ride.receiptId ? `receipt:${ride.receiptId}:${ride.version}:${p?.status}:${ride.refundedTzs}` : null, () => api.get<Receipt>(`/receipts/${ride.receiptId}`));
  return (
    <>
      <div className="stack">
        <small>{ride.code}</small><h1>Safari imekamilika</h1>
        {p?.status === 'WAIVED' ? <><h2>Safari ya jaribio ni bure</h2><p>Usimlipe dereva. {ride.finalFareTzs !== null ? <>Kama ingekuwa ya kulipia, nauli ingekuwa {formatTzs(ride.finalFareTzs)}.</> : 'GPS haikutosha kupima nauli ya kulinganisha.'}</p></>
          : ride.fareStatus === 'REVIEW' ? <Notice tone="warn"><b>Nauli inahakikiwa.</b> GPS haikutosha kupima safari. Usilipe hadi nauli ithibitishwe. Haitazidi {formatTzs(ride.estimatedFareTzs)}.</Notice>
          : p && <div className="apart"><span className="big">{formatTzs(p.amountTzs ?? 0)}</span><Badge tone={PAYMENT[p.status].tone}>{PAYMENT[p.status].label}</Badge></div>}
        {p?.status === 'PENDING' && ride.fareStatus === 'FINAL' && <p>{p.method === 'CASH' ? <>Mpe {ride.driver?.name ?? 'dereva'} taslimu. Hali itabadilika akithibitisha.</> : p.underReview ? 'Kiasi kilichopokelewa hakilingani na nauli. Mhasibu anakagua.' : 'Tunasubiri uthibitisho wa mtoa huduma wa malipo. Usilipe mara mbili.'}</p>}
      </div>
      {DemoPay && p?.method === 'MOBILE' && p.status === 'PENDING' && !p.underReview && ride.fareStatus === 'FINAL' && <Suspense><DemoPay rideId={ride.id} onDone={() => void onRefresh()} /></Suspense>}
      <Rating ride={ride} onRide={onRide} />
      {ride.receiptId && p?.status !== 'WAIVED' && <Loaded of={receipt}>{(r) => <ReceiptCard r={r} />}</Loaded>}
      <div className="actions end"><Button onClick={onClose}>Safari nyingine</Button><Button kind="secondary" onClick={onHelp}>Nimepata tatizo</Button></div>
    </>
  );
}

export function Rating({ ride, onRide }: { ride: Ride; onRide: (r: Ride) => void }) {
  const api = useApi();
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const rate = useAction((key) => api.post<Ride>(`/rides/${ride.id}/rating`, { stars, ...(comment.trim() ? { comment: comment.trim() } : {}) }, key), { onDone: onRide });
  if (ride.myRating) return <div className="stack"><h3>Asante, umetoa nyota {ride.myRating}.</h3></div>;
  return (
    <section className="stack" aria-label="Tathmini">
      <h3>Safari ilikuwaje?</h3><Stars value={stars} onPick={setStars} />
      {stars > 0 && <><div className="field"><label htmlFor="comment">Maoni, si lazima</label><input id="comment" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} /></div><Button kind="secondary" busy={rate.busy} onClick={() => void rate.run()}>Tuma nyota {stars}</Button></>}
      <ErrorText error={rate.error} />
    </section>
  );
}

const BASIS: Record<string, string> = { MEASURED: 'Umbali uliosafiri', DECISION: 'Uamuzi wa mhasibu' };
export function ReceiptCard({ r }: { r: Receipt }) {
  const b = r.breakdown;
  return (
    <section className="receipt" aria-label="Risiti">
      <div className="apart"><h3>Risiti {r.number}</h3>{r.sample && <Badge>Ya mfano</Badge>}</div>
      <Stops from={r.fromLabel} to={r.toLabel} />
      <Rows items={[
        ['Tarehe', formatDateTime(r.completedAt)], ['Safari', r.rideCode], ['Dereva', r.driverName], ['Chombo', `${VEHICLE_LABEL_SW[r.vehicleClass]} · ${r.plate}`], ['Umbali na muda', `${formatKm(r.metres)} · ${formatMinutes(r.seconds)}`],
        ['Njia ya malipo', r.payment.method === 'CASH' ? 'Taslimu' : 'Pesa kwa simu'], ['Hali', PAYMENT[r.payment.status].label], r.fareBasis && BASIS[r.fareBasis] ? ['Msingi wa nauli', BASIS[r.fareBasis]] : null,
      ]} />
      {r.finalFareTzs === null ? <p className="muted">Jumla itaonekana nauli ikithibitishwa.</p> : (
        <div className="rows total"><div><dt>{b.shortTrip ? 'Safari fupi' : 'Kuanzia, umbali na muda'}</dt><dd>{r.fareBasis === 'DECISION' ? '' : formatTzs(b.totalTzs)}</dd></div>{r.adjustments.map((a) => <div key={a.at}><dt>Marejesho: {a.reason}</dt><dd>−{formatTzs(a.amountTzs)}</dd></div>)}<div><dt>Jumla</dt><dd data-testid="receipt-total">{formatTzs(r.netTzs ?? r.finalFareTzs)}</dd></div></div>
      )}
    </section>
  );
}
