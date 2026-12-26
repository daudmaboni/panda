import { useEffect, useRef, useState } from 'react';
import type { CaseView, Ride } from '@ride/contracts';
import { CASE_LABEL_SW } from '@ride/contracts/labels';
import { formatTime } from '@ride/domain';
import { Icon } from './art';
import { useAction, useApi, useOnline, useResource } from './hooks';
import { Button, ErrorText, Notice, Select, Sheet } from './kit';
import { DEMO } from './login';

/** Works without data: it only opens the phone's own dialler. */
function CallHelp({ supportPhone }: { supportPhone: string | null | undefined }) {
  return (
    <div className="call">
      <h3>Piga simu bila data</h3>
      {DEMO ? <p className="muted">Kwenye huduma halisi hapa kuna kitufe cha kupiga namba ya dharura na namba ya msaada. Demo haimpigii mtu yeyote.</p> : (
        <>
          <a className="btn danger-solid" href="tel:112"><Icon name="phone" size={19} /><span>Piga 112, dharura</span></a>
          {supportPhone ? <a className="btn secondary" href={`tel:${supportPhone}`}><Icon name="phone" size={19} /><span>Piga msaada {supportPhone}</span></a> : <p className="muted">Namba ya msaada ya eneo hili haijawekwa bado.</p>}
        </>
      )}
    </div>
  );
}

const CHOICES = {
  rider: ['PLATE_MISMATCH', 'SAFETY', 'LOST_ITEM', 'FARE', 'PAYMENT', 'PRIVACY', 'OTHER'],
  driver: ['SAFETY', 'FARE', 'PAYMENT', 'LOST_ITEM', 'PRIVACY', 'OTHER'],
} as const;

export function HelpSheet({ ride, supportPhone, start = 'LOST_ITEM', onClose }: { ride: Pick<Ride, 'id' | 'code' | 'state'> | null; supportPhone?: string | null; start?: string; onClose: () => void }) {
  const api = useApi();
  const online = useOnline();
  const live = !!ride && ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(ride.state);
  const [mode, setMode] = useState<'SOS' | 'REPORT'>(live ? 'SOS' : 'REPORT');
  const choices = CHOICES[api.app as 'rider' | 'driver'].filter((c) => (ride ? c !== 'PLATE_MISMATCH' || api.app === 'rider' : c === 'PRIVACY' || c === 'OTHER' || c === 'LOST_ITEM'));
  const [category, setCategory] = useState<string>((choices as readonly string[]).includes(start) ? start : choices[0]!);
  const [text, setText] = useState('');
  const mine = useResource('cases', () => api.get<{ items: CaseView[] }>('/cases'), 4000);
  const sos = mine.data?.items.find((c) => c.rideId === ride?.id && c.category === 'EMERGENCY' && c.status !== 'CLOSED');

  const alarm = useAction((key) => api.post<CaseView>('/cases', { rideId: ride?.id, category: 'EMERGENCY' }, key), { onDone: () => void mine.refresh() });
  const [sent, setSent] = useState<CaseView | null>(null);
  const report = useAction((key) => api.post<CaseView>('/cases', { rideId: ride?.id, category, description: text }, key), { onDone: (c) => { setSent(c); setText(''); void mine.refresh(); } });
  // An alarm that could not leave the phone is sent again by itself when the network returns.
  const retry = useRef(alarm.run);
  retry.current = alarm.run;
  const waiting = alarm.error?.lost && !sos;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void retry.current(), 4000);
    return () => clearInterval(t);
  }, [waiting]);

  return (
    <Sheet title={mode === 'SOS' ? 'Dharura' : 'Msaada'} onClose={onClose}>
      {mode === 'SOS' ? (
        <>
          <div aria-live="assertive">
            {sos ? (sos.status === 'ACKNOWLEDGED'
              ? <Notice tone="good"><b>Mhudumu amepokea saa {formatTime(sos.acknowledgedAt!)}.</b> Anafuatilia safari {ride!.code}.</Notice>
              : <Notice tone="warn"><b>Taarifa imefika saa {formatTime(sos.createdAt)}.</b> Bado hakuna mhudumu aliyeipokea. Piga simu ukihitaji msaada sasa hivi.</Notice>)
              : waiting ? <Notice tone="bad"><b>Taarifa haijafika.</b> Hakuna mtandao. Tunajaribu tena kila sekunde chache. Piga simu usisubiri.</Notice>
                : alarm.busy ? <Notice>Inatuma taarifa ya dharura.</Notice>
                  : <p>Bonyeza ikiwa kuna hatari au ajali. Mhudumu wa zamu ataona safari hii na mahali pa mwisho pa chombo.</p>}
          </div>
          {!sos && <Button className="danger-solid" kind="plain" icon="alert" busy={alarm.busy} onClick={() => void alarm.run()}>{waiting ? 'Tuma tena sasa' : 'Tuma taarifa ya dharura'}</Button>}
          {!waiting && <ErrorText error={alarm.error} />}
          {DEMO && <p className="note">Demo: taarifa inaonekana kwa msimamizi wa demo tu. Hakuna mtu halisi anayepokea.</p>}
          <CallHelp supportPhone={supportPhone} />
          <Button kind="secondary" onClick={() => setMode('REPORT')}>Ni jambo jingine, si dharura</Button>
        </>
      ) : sent ? (
        <>
          <Notice tone="good"><b>Tumepokea taarifa yako.</b> {CASE_LABEL_SW[sent.category]} · saa {formatTime(sent.createdAt)}. Majibu yataonekana hapa chini.</Notice>
          <Button kind="secondary" onClick={onClose}>Funga</Button>
        </>
      ) : (
        <>
          {live && <Button className="danger-solid" kind="plain" icon="alert" onClick={() => setMode('SOS')}>Hii ni dharura</Button>}
          <Select label="Tatizo ni nini?" value={category} onChange={(e) => setCategory(e.target.value)} options={choices.map((c) => [c, CASE_LABEL_SW[c]!] as const)} />
          <div className="field"><label htmlFor="case-text">Eleza kwa ufupi</label><textarea id="case-text" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></div>
          <Button busy={report.busy} onClick={() => void report.run()} why={text.trim().length < 3 ? 'Andika maelezo mafupi kwanza.' : !online ? 'Hakuna mtandao sasa. Maelezo yako yamebaki hapa.' : undefined}>Tuma taarifa</Button>
          <ErrorText error={report.error} />
        </>
      )}
      {mode === 'REPORT' && !!mine.data?.items.length && (
        <section><h3>Taarifa zako</h3>{mine.data.items.slice(0, 5).map((c) => <div className="line" key={c.id}><div className="apart"><b>{CASE_LABEL_SW[c.category]}</b><small>{c.status === 'OPEN' ? 'Imetumwa' : c.status === 'ACKNOWLEDGED' ? 'Inafuatiliwa' : 'Imefungwa'}</small></div>{c.description && <p className="muted">{c.description}</p>}{c.resolution && <p>Jibu: {c.resolution}</p>}</div>)}</section>
      )}
    </Sheet>
  );
}

const QUICK = {
  rider: ['Nakuja sasa hivi', 'Niko geti la pili', 'Nisubiri dakika mbili'],
  driver: ['Niko njiani', 'Nimefika, niko nje', 'Uko upande gani?'],
};
export function ChatSheet({ ride, onRide, onClose }: { ride: Ride; onRide: (r: Ride) => void; onClose: () => void }) {
  const api = useApi();
  const [text, setText] = useState('');
  const send = useAction((key, body: string) => api.post<Ride>(`/rides/${ride.id}/messages`, { body }, key), { onDone: (r) => { onRide(r); setText(''); } });
  const open = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(ride.state);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ block: 'nearest' }), [ride.messages.length]);
  return (
    <Sheet title={api.app === 'rider' ? `Ujumbe kwa ${ride.driver?.name ?? 'dereva'}` : `Ujumbe kwa ${ride.rider?.name ?? 'abiria'}`} onClose={onClose}>
      <p className="muted">Namba za simu hazionyeshwi kwa upande wowote.</p>
      <div className="chat" aria-live="polite">
        {ride.messages.map((m) => <div key={m.id} className={m.mine ? 'mine' : ''}><p>{m.body}</p><small>{formatTime(m.sentAt)}</small></div>)}
        {!ride.messages.length && <p className="muted">Bado hakuna ujumbe.</p>}<div ref={end} />
      </div>
      {open ? (
        <>
          <div className="chips">{QUICK[api.app as 'rider' | 'driver'].map((q) => <button type="button" key={q} disabled={send.busy} onClick={() => void send.run(q)}>{q}</button>)}</div>
          <form className="inline" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send.run(text.trim()); }}>
            <input aria-label="Andika ujumbe" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} placeholder="Andika ujumbe" /><Button type="submit" busy={send.busy} disabled={!text.trim()}>Tuma</Button>
          </form>
        </>
      ) : <p className="muted">Safari imeisha, kwa hiyo ujumbe mpya umefungwa. Tumia Msaada.</p>}
      <ErrorText error={send.error} />
    </Sheet>
  );
}
