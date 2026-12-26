import { useState } from 'react';
import type { Metrics } from '@ride/contracts';
import { VEHICLE_LABEL_SW, formatTzs, tzDay } from '@ride/domain';
import { Loaded, Notice, Rows, useApi } from '@ride/ui';
import type { Desk } from './app';
import { DayPicker, useDesk, Table } from './shared';

const time = (s: number | null) => (s === null ? 'Hakuna sampuli' : s < 60 ? `Sekunde ${s}` : `Dakika ${Math.round(s / 60)}`);

export function OverviewPage({ desk }: { desk: Desk }) {
  const api = useApi();
  const [day, setDay] = useState(tzDay());
  const m = useDesk(desk, `metrics:${day}`, () => api.get<Metrics>(`/admin/metrics?date=${day}`));
  return (
    <>
      <div className="desk-head"><h1>{day === tzDay() ? 'Leo' : 'Muhtasari'}</h1><DayPicker day={day} onDay={setDay} /></div>
      <Loaded of={m} lines={6}>{(d) => {
        const busy = [...d.hourly].filter((h) => h.requests > 0).sort((a, b) => b.requests - a.requests).slice(0, 3);
        const sum = (k: 'grossTzs' | 'commissionTzs' | 'driverTzs' | 'paidTzs') => d.byClass.reduce((s, c) => s + c[k], 0);
        return (
          <>
            {d.criticalCases > 0 && <Notice tone="bad"><b>Dharura {d.criticalCases} hazijafungwa.</b> {desk.can('cases.handle') ? <a href="#/matukio">Fungua Matukio</a> : 'Mhudumu wa zamu anazishughulikia.'}</Notice>}
            <div className="tiles">
              <Tile label="Maombi" value={d.requests} />
              <Tile label="Yaliyokamilika" value={d.completed} />
              <Tile label="Yaliyoghairiwa" value={d.cancelled} />
              <Tile label="Bila dereva" value={d.noDriver} />
              <Tile label="Bado yanaendelea" value={d.pending} />
              <Tile label="Madereva hewani" value={`${d.driversOnline}`} note={`${d.driversFree} bila safari sasa`} />
            </div>
            <div className="cols">
              <section className="card"><h2>Ubora wa huduma</h2><Rows items={[
                ['Kiwango cha kukamilika', d.completionRate === null ? 'Hakuna sampuli' : `${Math.round(d.completionRate * 100)}%`], ['Maombi yaliyohesabiwa', d.requests - d.pending], ['Muda wa kufika, wa kati', time(d.arrival.medianSeconds)], ['Muda wa kufika, 90% ndani ya', time(d.arrival.p90Seconds)], ['Sampuli za muda wa kufika', d.arrival.samples],
                ['Saa zenye maombi mengi', busy.length ? busy.map((h) => `${String(h.hour).padStart(2, '0')}:00 (${h.requests})`).join(', ') : 'Bado hakuna'],
              ]} /><p className="muted">Maombi ambayo bado yanasubiri hayamo kwenye kiwango. Muda wa kufika huhesabiwa tangu dereva akubali.</p></section>
              <section className="card"><h2>Fedha za safari za siku hii</h2><Rows items={[['Nauli zote', formatTzs(sum('grossTzs'))], ['Zilizothibitishwa kulipwa', formatTzs(sum('paidTzs'))], ['Sehemu ya madereva', formatTzs(sum('driverTzs'))], ['Kamisheni', formatTzs(sum('commissionTzs'))]]} /></section>
            </div>
            <Table label="Fedha kwa aina ya chombo"><thead><tr><th>Chombo</th><th className="n">Safari</th><th className="n">Nauli</th><th className="n">Madereva</th><th className="n">Kamisheni</th></tr></thead><tbody>
              {d.byClass.map((c) => <tr key={c.vehicleClass}><td><b>{VEHICLE_LABEL_SW[c.vehicleClass]}</b></td><td className="n">{c.trips}</td><td className="n">{formatTzs(c.grossTzs)}</td><td className="n">{formatTzs(c.driverTzs)}</td><td className="n">{formatTzs(c.commissionTzs)}</td></tr>)}
              {!d.byClass.length && <tr><td colSpan={5}>Hakuna safari iliyokamilika siku hii.</td></tr>}
            </tbody></Table>
          </>
        );
      }}</Loaded>
    </>
  );
}
const Tile = ({ label, value, note }: { label: string; value: string | number; note?: string }) => <div><small>{label}</small><div className="big">{value}</div>{note && <small>{note}</small>}</div>;
