import { useState } from 'react';
import type { PersonalCode, TrialPerson } from '@ride/contracts';
import { VEHICLE_CLASSES, VEHICLE_LABEL_SW, formatDateTime, tzDay, type VehicleClass } from '@ride/domain';
import { Avatar, Badge, Button, CopyButton, Empty, Field, Loaded, Notice, Select, Sheet, useAction, useApi, useToast } from '@ride/ui';
import type { Desk } from './app';
import { Problem, useDesk } from './shared';

const linkFor = (kind: 'RIDER' | 'DRIVER') => `${location.origin}/${kind === 'DRIVER' ? 'dereva' : 'abiria'}/`;
const spaced = (code: string) => code.replace(/(\d{4})(?=\d)/g, '$1 ');

/** Private trial only: the owner decides who may take part and hands each person a code. */
export function PeoplePage({ desk }: { desk: Desk }) {
  const api = useApi();
  const toast = useToast();
  const [adding, setAdding] = useState<'RIDER' | 'DRIVER' | null>(null);
  const [given, setGiven] = useState<PersonalCode | null>(null);
  const [removing, setRemoving] = useState<TrialPerson | null>(null);
  const list = useDesk(desk, 'people', () => api.get<{ items: TrialPerson[] }>('/admin/people'));
  const done = (c: PersonalCode) => { setAdding(null); setGiven(c); void list.refresh(); };
  const fresh = useAction((_key, id: string) => api.post<PersonalCode>(`/admin/people/${id}/code`), { onDone: done, onError: (e) => toast(e.message, { bad: true }) });
  const remove = useAction((_key, id: string) => api.post(`/admin/people/${id}/remove`), { onDone: () => { setRemoving(null); toast('Ameondolewa kwenye jaribio.'); void list.refresh(); } });
  return (
    <>
      <div className="desk-head"><h1>Watu wa jaribio</h1><div className="filters"><Button className="fit" onClick={() => setAdding('RIDER')}>Ongeza abiria</Button><Button className="fit" kind="secondary" onClick={() => setAdding('DRIVER')}>Ongeza dereva</Button></div></div>
      <p className="muted">Ni watu walio hapa tu wanaoweza kuingia. Safari zote ni bure.</p>
      <Loaded of={list} lines={4}>{(d) => (d.items.length ? d.items.map((p) => (
        <article className="card" key={p.id}>
          <div className="row"><Avatar name={p.name ?? '?'} /><span className="grow"><b>{p.name}</b><br /><small>{p.kind === 'DRIVER' ? `Dereva · ${p.plate ?? ''}` : 'Abiria'} · {p.phoneMasked} · safari {p.trips}</small></span>
            <Badge tone={!p.active ? 'grey' : p.locked ? 'warn' : p.lastSeenAt ? 'good' : 'info'}>{!p.active ? 'Ameondolewa' : p.locked ? 'Amekosea mara nyingi' : p.lastSeenAt ? 'Ameshaingia' : 'Hajaingia bado'}</Badge></div>
          {p.lastSeenAt && <small>Aliingia mara ya mwisho {formatDateTime(p.lastSeenAt)}</small>}
          <div className="small-btns"><Button className="fit" kind="secondary" busy={fresh.busy} onClick={() => void fresh.run(p.id)}>{p.active ? 'Mpe namba mpya ya siri' : 'Mrudishe kwenye jaribio'}</Button>{p.active && <Button className="fit" kind="danger" onClick={() => setRemoving(p)}>Ondoa</Button>}</div>
        </article>
      )) : <Empty title="Bado hujaongeza mtu"><p>Anza na dereva mmoja na abiria mmoja, kisha jaribuni safari fupi.</p></Empty>)}</Loaded>
      {adding && <Invite kind={adding} onClose={() => setAdding(null)} onDone={done} />}
      {given && (
        <Sheet title={`Namba ya siri ya ${given.name}`} onClose={() => setGiven(null)}>
          <Notice tone="warn"><b>Inaonekana mara hii tu.</b> Mpe {given.name} mwenyewe. Ikipotea, bonyeza “Mpe namba mpya ya siri”.</Notice>
          <p className="big" data-testid="personal-code">{spaced(given.code)}</p>
          <p>Afungue <b>{linkFor(given.kind)}</b> kwenye simu yake, kisha aingize namba yake ya simu na namba hii.</p>
          <CopyButton label="Nakili ujumbe wa kumtumia" text={`Habari ${given.name}. Fungua ${linkFor(given.kind)} kisha uingie kwa namba yako ya simu na namba hii ya siri: ${spaced(given.code)}. Usimpe mtu mwingine.`} />
          <Button kind="plain" onClick={() => setGiven(null)}>Nimeshampa</Button>
        </Sheet>
      )}
      {removing && (
        <Sheet title={`Umuondoe ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p>Atatolewa kwenye app papo hapo. Safari zake za zamani zitabaki, na unaweza kumrudisha baadaye.</p>
          <Button kind="plain" className="danger-solid" busy={remove.busy} onClick={() => void remove.run(removing.id)}>Muondoe</Button><Button kind="plain" onClick={() => setRemoving(null)}>Sio sasa</Button><Problem error={remove.error} />
        </Sheet>
      )}
    </>
  );
}

const EMPTY = { name: '', phone: '', licenceNo: '', licenceExpires: '', insuranceExpires: '', plate: '', vehicleClass: 'BODA' as VehicleClass, colour: '', sighted: false };
function Invite({ kind, onClose, onDone }: { kind: 'RIDER' | 'DRIVER'; onClose: () => void; onDone: (c: PersonalCode) => void }) {
  const api = useApi();
  const [f, setF] = useState(EMPTY);
  const set = (p: Partial<typeof EMPTY>) => setF((o) => ({ ...o, ...p }));
  const drives = kind === 'DRIVER';
  const save = useAction(() => {
    const { name, phone, sighted: _seen, ...driver } = f;
    return api.post<PersonalCode>('/admin/people', { name, phone, ...(drives ? { driver: { ...driver, sighted: true } } : {}) });
  }, { onDone });
  const err = save.error?.fields ?? {};
  const ready = f.name.trim().length > 1 && f.phone.trim().length > 8 && (!drives || (f.licenceNo && f.licenceExpires && f.insuranceExpires && f.plate && f.colour && f.sighted));
  return (
    <Sheet title={drives ? 'Ongeza dereva' : 'Ongeza abiria'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
        <Notice>Muongeze mtu unayemjua, ambaye amekubali kushiriki. Mwambie kwamba app itahifadhi jina, simu na njia za safari zake.</Notice>
        <Field label="Jina" maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} error={err.name} />
        <Field label="Namba ya simu" type="tel" inputMode="tel" placeholder="0712 345 678" value={f.phone} onChange={(e) => set({ phone: e.target.value })} error={err.phone} />
        {drives && <>
          <Select label="Chombo" value={f.vehicleClass} onChange={(e) => set({ vehicleClass: e.target.value as VehicleClass })} options={VEHICLE_CLASSES.map((c) => [c, VEHICLE_LABEL_SW[c]] as const)} />
          <Field label="Namba ya chombo" maxLength={15} value={f.plate} onChange={(e) => set({ plate: e.target.value })} error={err['driver.plate']} />
          <Field label="Rangi ya chombo" maxLength={30} value={f.colour} onChange={(e) => set({ colour: e.target.value })} error={err['driver.colour']} />
          <Field label="Namba ya leseni ya udereva" maxLength={30} value={f.licenceNo} onChange={(e) => set({ licenceNo: e.target.value })} error={err['driver.licenceNo']} />
          <Field label="Leseni inaisha lini?" type="date" min={tzDay()} value={f.licenceExpires} onChange={(e) => set({ licenceExpires: e.target.value })} error={err['driver.licenceExpires']} />
          <Field label="Bima ya chombo inaisha lini?" type="date" min={tzDay()} value={f.insuranceExpires} onChange={(e) => set({ insuranceExpires: e.target.value })} error={err['driver.insuranceExpires']} />
          <label className="check"><input type="checkbox" checked={f.sighted} onChange={(e) => set({ sighted: e.target.checked })} /><span>Nimeona kwa macho yangu leseni, bima na kadi ya chombo{f.vehicleClass === 'BODA' ? ', na helmeti mbili' : ''}</span></label>
        </>}
        <Button type="submit" busy={save.busy} disabled={!ready}>Hifadhi na upate namba ya siri</Button><Problem error={save.error} />
      </form>
    </Sheet>
  );
}
