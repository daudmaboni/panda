import { useState } from 'react';
import type { DriverState } from '@ride/contracts';
import { DOCUMENT_LABEL_SW, DRIVER_DOCUMENTS, TRIAL_DRIVER_DOCUMENTS, TRIAL_VEHICLE_DOCUMENTS, VEHICLE_CLASSES, VEHICLE_DOCUMENTS, VEHICLE_LABEL_SW, tzDay, type DocumentType, type VehicleClass } from '@ride/domain';
import { Badge, Button, DEMO, PILOT, ErrorText, Field, HelpSheet, Loaded, Notice, Rows, Select, Sheet, useAction, useApi, useResource, useStored, type Signed } from '@ride/ui';

type Doc = DriverState['documents'][number];
const STATUS = {
  PENDING: { label: 'Inasubiri kuhakikiwa', tone: 'warn' }, APPROVED: { label: 'Imeidhinishwa', tone: 'good' }, REJECTED: { label: 'Imekataliwa', tone: 'bad' }, SUSPENDED: { label: 'Imesimamishwa', tone: 'bad' },
} as const;
const dateSw = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));

export function AccountPage({ session, state: s, onState }: { session: Signed; state: DriverState; onState: (s: DriverState) => void }) {
  const [editing, setEditing] = useState(false);
  const [help, setHelp] = useState(false);
  const [doc, setDoc] = useState<{ type: DocumentType; vehicleId?: string } | null>(null);
  const out = useAction(() => session.signOut());
  if (!s.applied || editing) return <Application state={s} onState={(n) => { onState(n); setEditing(false); }} onBack={s.applied ? () => setEditing(false) : undefined} />;
  const st = STATUS[s.status];
  return (
    <main className="page">
      <div className="apart wrap"><h1>{session.me.name ?? 'Akaunti yangu'}</h1><Badge tone={st.tone}>{st.label}</Badge></div>
      {s.status === 'PENDING' && <Notice>Mhakiki anakagua taarifa zako. Utapata jibu hapa. Hakikisha nyaraka zote hapa chini zimewasilishwa.</Notice>}
      {(s.status === 'REJECTED' || s.status === 'SUSPENDED') && <Notice tone="bad"><b>Sababu: {s.statusReason ?? 'haijaandikwa'}.</b> {s.status === 'REJECTED' ? 'Rekebisha kisha utume tena.' : 'Wasiliana na msaada.'}</Notice>}
      {(s.status === 'PENDING' || s.status === 'REJECTED') && <Button kind="secondary" onClick={() => setEditing(true)}>Rekebisha maombi</Button>}
      <section className="card"><h2>Taarifa zangu</h2><Rows items={[['Simu', session.me.phoneMasked], ['Eneo la kazi', s.zone?.name ?? 'Halijachaguliwa']]} /></section>
      <section className="card"><h2>Nyaraka za dereva</h2><Documents types={PILOT ? TRIAL_DRIVER_DOCUMENTS : DRIVER_DOCUMENTS} docs={s.documents} onPick={(type) => setDoc({ type })} /></section>
      {s.vehicles.map((v) => (
        <section className="card" key={v.id}>
          <div className="apart wrap"><span className="plate">{v.plate}</span><Badge tone={STATUS[v.status as keyof typeof STATUS]?.tone ?? 'grey'}>{STATUS[v.status as keyof typeof STATUS]?.label ?? v.status}</Badge></div>
          {v.statusReason && <p className="error">{v.statusReason}</p>}
          <Rows items={[['Aina', VEHICLE_LABEL_SW[v.vehicleClass]], ['Rangi na modeli', `${v.colour} · ${v.model}`], ['Uwezo', `Abiria ${v.seats}`]]} />
          <Documents types={PILOT ? TRIAL_VEHICLE_DOCUMENTS : VEHICLE_DOCUMENTS} docs={v.documents} onPick={(type) => setDoc({ type, vehicleId: v.id })} />
        </section>
      ))}
      <Button kind="secondary" icon="help" onClick={() => setHelp(true)}>Msaada na malalamiko</Button>
      <Button kind="danger" icon="out" busy={out.busy} onClick={() => void out.run()} why={s.ride ? 'Maliza safari kwanza.' : s.online ? 'Toka hewani kwanza.' : undefined}>Ondoka kwenye akaunti</Button>
      <ErrorText error={out.error} />
      {help && <HelpSheet ride={null} supportPhone={s.supportPhone} onClose={() => setHelp(false)} />}
      {doc && <SubmitDocument {...doc} onClose={() => setDoc(null)} onState={onState} />}
    </main>
  );
}

function Documents({ types, docs, onPick }: { types: readonly DocumentType[]; docs: Doc[]; onPick: (t: DocumentType) => void }) {
  return (
    <div>{types.map((t) => {
      const all = docs.filter((d) => d.type === t);
      const good = all.find((d) => d.status === 'APPROVED');
      const waiting = all.find((d) => d.status === 'PENDING');
      const refused = all.find((d) => d.status === 'REJECTED');
      const days = good ? Math.ceil((Date.parse(good.expiresAt) - Date.now()) / 86_400_000) : null;
      const [tone, text] = waiting ? ['warn', 'Inahakikiwa'] as const : days !== null && days <= 0 ? ['bad', 'Imeisha muda'] as const : days !== null ? [days <= 30 ? 'warn' : 'good', days <= 30 ? `Siku ${days} zimebaki` : `Hadi ${dateSw(good!.expiresAt)}`] as const : refused ? ['bad', 'Imekataliwa'] as const : ['bad', 'Haijawasilishwa'] as const;
      const needs = !waiting && (days === null || days <= 30);
      return <div className="line" key={t}><div className="apart wrap"><span><b>{DOCUMENT_LABEL_SW[t]}</b>{refused?.reason && !waiting && <><br /><small className="error">{refused.reason}</small></>}</span><span className="row"><Badge tone={tone}>{text}</Badge>{needs && <button type="button" className="link" onClick={() => onPick(t)}>Wasilisha</button>}</span></div></div>;
    })}</div>
  );
}

function SubmitDocument({ type, vehicleId, onClose, onState }: { type: DocumentType; vehicleId?: string; onClose: () => void; onState: (s: DriverState) => void }) {
  const api = useApi();
  const [until, setUntil] = useState('');
  const send = useAction((key) => api.post<DriverState>('/driver/documents', { type, vehicleId, expiresAt: until }, key), { onDone: (s) => { onState(s); onClose(); } });
  return (
    <Sheet title={DOCUMENT_LABEL_SW[type]} onClose={onClose}>
      {DEMO ? (
        <><Notice>Demo haipokei picha wala hati halisi. Mfumo utatengeneza hati ya mfano yenye tarehe utakayoweka.</Notice>
          <Field label="Inaisha lini?" type="date" min={tzDay()} value={until} onChange={(e) => setUntil(e.target.value)} error={send.error?.fields.expiresAt} />
          <Button busy={send.busy} disabled={!until} onClick={() => void send.run()}>Wasilisha hati ya mfano</Button>{!send.error?.fields.expiresAt && <ErrorText error={send.error} />}</>
      ) : PILOT ? <Notice>Mwonyeshe mmiliki wa jaribio hati hii mpya ana kwa ana.</Notice> : <Notice tone="warn">Kupakia nyaraka kumefungwa hadi hifadhi salama ya nyaraka na usajili wa ulinzi wa taarifa vikamilike. Peleka nyaraka zako kituoni.</Notice>}
    </Sheet>
  );
}

function Application({ state: s, onState, onBack }: { state: DriverState; onState: (s: DriverState) => void; onBack?: () => void }) {
  const api = useApi();
  const meta = useResource('meta', () => api.get<{ zones: { slug: string; name: string }[] }>('/meta'));
  const v = s.vehicles[0];
  const [f, setF] = useStored('driver-apply:draft', {
    name: '', zone: s.zone?.slug ?? '', licenceNo: '', plate: v?.plate ?? '', vehicleClass: (v?.vehicleClass ?? 'BODA') as VehicleClass, colour: v?.colour ?? '', model: v?.model ?? '', seats: v?.seats ?? 1, helmets: 2, ownerConsent: false,
  });
  const set = (p: Partial<typeof f>) => setF((o) => ({ ...o, ...p }));
  const send = useAction((key) => api.post<DriverState>('/driver/application', {
    name: f.name, zone: f.zone || meta.data?.zones[0]?.slug, licenceNo: f.licenceNo, vehicle: { plate: f.plate, vehicleClass: f.vehicleClass, colour: f.colour, model: f.model, seats: f.vehicleClass === 'BODA' ? 1 : f.seats, helmets: f.helmets, ownerConsent: f.ownerConsent },
  }, key), { onDone: onState });
  const err = send.error?.fields ?? {};
  return (
    <main className="page"><h1>Maombi ya udereva</h1>
      {DEMO && <Notice tone="warn">Demo: tumia taarifa za kubuni tu. Usiandike namba halisi ya leseni au ya chombo.</Notice>}
      <Loaded of={meta}>{(m) => (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void send.run(); }}>
          <section className="card"><h2>Wewe</h2>
            <Field label="Jina kamili" autoComplete="name" required minLength={2} maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} error={err.name} />
            <Field label="Namba ya leseni ya udereva" required minLength={4} maxLength={30} value={f.licenceNo} onChange={(e) => set({ licenceNo: e.target.value })} error={err.licenceNo} />
            <Select label="Eneo la kazi" value={f.zone || m.zones[0]?.slug} onChange={(e) => set({ zone: e.target.value })} options={m.zones.map((z) => [z.slug, z.name] as const)} />
          </section>
          <section className="card"><h2>Chombo</h2>
            <Select label="Aina" value={f.vehicleClass} onChange={(e) => set({ vehicleClass: e.target.value as VehicleClass, seats: e.target.value === 'BODA' ? 1 : 3 })} options={VEHICLE_CLASSES.map((c) => [c, VEHICLE_LABEL_SW[c]] as const)} />
            <Field label="Namba ya chombo" required minLength={4} maxLength={15} value={f.plate} onChange={(e) => set({ plate: e.target.value })} error={err['vehicle.plate']} />
            <Field label="Rangi" required minLength={3} maxLength={30} value={f.colour} onChange={(e) => set({ colour: e.target.value })} error={err['vehicle.colour']} />
            <Field label="Modeli" required minLength={2} maxLength={40} value={f.model} onChange={(e) => set({ model: e.target.value })} error={err['vehicle.model']} />
            {f.vehicleClass === 'BAJAJI' ? <Select label="Uwezo wa abiria" value={String(f.seats)} onChange={(e) => set({ seats: Number(e.target.value) })} options={[['1', '1'], ['2', '2'], ['3', '3']]} />
              : <Select label="Helmeti zinazofaa" value={String(f.helmets)} onChange={(e) => set({ helmets: Number(e.target.value) })} options={[['0', '0'], ['1', '1'], ['2', '2 au zaidi']]} hint="Boda hupitishwa ikiwa na helmeti mbili." />}
            <label className="check"><input type="checkbox" checked={f.ownerConsent} onChange={(e) => set({ ownerConsent: e.target.checked })} /><span>Mwenye chombo ameniruhusu kukitumia, au chombo ni changu</span></label>
          </section>
          <Button type="submit" busy={send.busy}>Tuma maombi</Button><ErrorText error={send.error} />{onBack && <Button kind="plain" onClick={onBack}>Rudi bila kubadili</Button>}
        </form>
      )}</Loaded>
    </main>
  );
}
