import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { AdminCase } from '@ride/contracts';
import { ROLE_LABEL_SW, hasPermission, type Permission, type Role } from '@ride/domain';
import { Button, Header, Icon, IconButton, PILOT, Rows, Sheet, useAction, useApi, useRealtime, useResource, useRoute, useStored, useToast, type IconName, type Signed } from '@ride/ui';
import { AuditPage, CalculatorPage, RegulatorPage, ShiftsPage } from './back-office';
import { CasesPage } from './cases';
import { DriversPage } from './drivers';
import { FaresPage } from './fares';
import { PeoplePage } from './people';
import { FinancePage } from './finance';
import { OverviewPage } from './overview';
import { RidesPage } from './rides';

export interface Desk { can: (p: Permission) => boolean; /** Grows whenever something changed, so that open pages reload. */ beat: number; me: Signed['me'] }

/** A free trial has no roster, money or reports to the regulator. */
const UNUSED_IN_TRIAL = ['zamu', 'fedha', 'latra', 'kikokotoo'];
interface Section { path: string; name: string; icon: IconName; needs: Permission; page: (d: Desk, rest: string[]) => ReactNode }
const ALL: Section[] = [
  { path: 'watu', name: 'Watu wa jaribio', icon: 'person', needs: 'people.manage', page: (d) => <PeoplePage desk={d} /> },
  { path: 'muhtasari', name: 'Muhtasari', icon: 'chart', needs: 'metrics.read', page: (d) => <OverviewPage desk={d} /> },
  { path: 'matukio', name: 'Matukio', icon: 'alert', needs: 'cases.handle', page: (d) => <CasesPage desk={d} /> },
  { path: 'safari', name: 'Safari', icon: 'list', needs: 'rides.read', page: (d, [id]) => <RidesPage desk={d} id={id} /> },
  { path: 'madereva', name: 'Madereva', icon: 'wheel', needs: 'drivers.read', page: (d) => <DriversPage desk={d} /> },
  { path: 'zamu', name: 'Zamu', icon: 'clock', needs: 'drivers.read', page: (d) => <ShiftsPage desk={d} /> },
  { path: 'fedha', name: 'Fedha', icon: 'cash', needs: 'finance.read', page: (d) => <FinancePage desk={d} /> },
  { path: 'bei', name: 'Bei na mipaka', icon: 'tag', needs: 'fares.read', page: (d) => <FaresPage desk={d} /> },
  { path: 'latra', name: 'Taarifa za LATRA', icon: 'doc', needs: 'regulator.read', page: () => <RegulatorPage /> },
  { path: 'kikokotoo', name: 'Kikokotoo', icon: 'note', needs: 'metrics.read', page: () => <CalculatorPage /> },
  { path: 'kumbukumbu', name: 'Kumbukumbu', icon: 'shield', needs: 'audit.read', page: () => <AuditPage /> },
];
const SECTIONS = ALL.filter((s) => (PILOT ? !UNUSED_IN_TRIAL.includes(s.path) : s.path !== 'watu'));

export function AdminApp({ session }: { session: Signed }) {
  const api = useApi();
  const toast = useToast();
  const [section, ...rest] = useRoute();
  const [last, setLast] = useStored(`admin:section:${session.me.id}`, '');
  const [beat, setBeat] = useState(0);
  const [account, setAccount] = useState(false);
  const can = useCallback((p: Permission) => hasPermission(session.me.roles, p), [session.me.roles]);
  const mine = SECTIONS.filter((s) => can(s.needs));
  const current = mine.find((s) => s.path === section) ?? mine.find((s) => s.path === last) ?? mine[0];
  useEffect(() => { if (current) setLast(current.path); }, [current, setLast]);
  useEffect(() => { window.scrollTo(0, 0); }, [section, rest[0]]);

  // Many changes arrive together during a trip, so pages reload at most about once a second.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useRealtime('admin', true, () => { timer.current ??= setTimeout(() => { timer.current = null; setBeat((n) => n + 1); }, 900); });

  const cases = useResource(can('cases.handle') ? 'open-cases' : null, () => api.get<{ items: AdminCase[] }>('/admin/cases?status=OPEN'), 15_000);
  useEffect(() => { void cases.refresh(); }, [beat, cases.refresh]);
  const open = cases.data?.items ?? [];
  const urgent = open.filter((c) => c.severity === 'CRITICAL');
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!cases.data) return;
    const fresh = urgent.filter((c) => known.current && !known.current.has(c.id));
    known.current = new Set(urgent.map((c) => c.id));
    if (fresh.length) toast('Taarifa mpya ya dharura. Fungua Matukio sasa.', { bad: true });
  }, [cases.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const out = useAction(() => session.signOut());

  return (
    <>
      <Header session={session} suffix="Uendeshaji"><IconButton name="person" label="Akaunti yangu" onClick={() => setAccount(true)} /></Header>
      <div className="desk">
        <nav className="side" aria-label="Sehemu za dawati">{mine.map((s) => <a key={s.path} href={`#/${s.path}`} aria-current={s === current ? 'page' : undefined}><Icon name={s.icon} />{s.name}{s.path === 'matukio' && open.length > 0 && <span className={`badge ${urgent.length ? 'bad' : 'grey'}`}>{open.length}</span>}</a>)}</nav>
        <main className="desk-main">{current ? current.page({ can, beat, me: session.me }, current.path === section ? rest : []) : <p>Akaunti hii haina sehemu yoyote iliyoruhusiwa.</p>}</main>
      </div>
      {account && <Sheet title="Akaunti yangu" onClose={() => setAccount(false)}><Rows items={[['Jina', session.me.name], ['Simu', session.me.phoneMasked], ['Jukumu', session.me.roles.map((r) => ROLE_LABEL_SW[r as Role] ?? r).join(', ')]]} /><Button kind="danger" icon="out" busy={out.busy} onClick={() => void out.run()}>Ondoka kwenye akaunti</Button></Sheet>}
    </>
  );
}
