import { useEffect, useState } from 'react';
import type { AppName, Me } from '@ride/contracts';
import { useAction, useApi, useResource } from './hooks';
import { Icon } from './art';
import { ErrorText, Sheet } from './kit';

/** Everything here exists only in the demo build. A test checks that the production bundle does not contain it. */
interface Account { phone: string; name: string; app: AppName; note: string }

const useAccounts = () => {
  const api = useApi();
  return useResource('demo-accounts', () => api.get<{ items: Account[] }>('/demo/accounts')).data?.items.filter((a) => a.app === api.app) ?? [];
};
function useDemoLogin(onDone: (me: Me) => void) {
  const api = useApi();
  // The same steps a person takes: ask for a code, read it, type it. Only the reading is done for them.
  return useAction(async (_key, phone: string) => {
    const { challengeId } = await api.post<{ challengeId: string }>('/auth/otp/request', { phone, app: api.app });
    const codes = await api.get<{ otp: string; totp: string | null }>(`/demo/codes?phone=${encodeURIComponent(phone)}`);
    return api.post<Me>('/auth/otp/verify', { challengeId, code: codes.otp, ...(codes.totp ? { totp: codes.totp } : {}) });
  }, { onDone });
}

function AccountList({ onDone }: { onDone: (me: Me) => void }) {
  const accounts = useAccounts();
  const login = useDemoLogin(onDone);
  return (
    <>
      <div className="demo-list">{accounts.map((a) => <button type="button" key={a.phone} disabled={login.busy} onClick={() => void login.run(a.phone)}><b>{a.name}</b><small>{a.note}</small></button>)}</div>
      <ErrorText error={login.error} />
    </>
  );
}

export const DemoAccounts = ({ onDone }: { onDone: (me: Me) => void }) => (
  <section className="demo-box" aria-label="Akaunti za demo"><div className="apart"><h3>Akaunti za demo</h3><span className="demo-tag">Demo</span></div><p className="muted">Watu wa kubuni. Hakuna ujumbe unaotumwa.</p><AccountList onDone={onDone} /></section>
);

const APPS = [['rider', 'abiria', 'Abiria'], ['driver', 'dereva', 'Dereva'], ['admin', 'admin', 'Msimamizi']] as const;
export function DemoSwitcher({ me, onDone }: { me: Me; onDone: (me: Me) => void }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [me.id]);
  return (
    <>
      <button type="button" className="demo-tag" onClick={() => setOpen(true)}>Demo <Icon name="down" size={14} /></button>
      {open && (
        <Sheet title="Demo" onClose={() => setOpen(false)}>
          <p className="muted">Fungua upande mwingine kwenye kichupo kipya uone safari ileile. Kwa dereva wa pili tumia dirisha la faragha au simu nyingine.</p>
          <div className="demo-list three">{APPS.map(([app, path, name]) => <a key={app} href={`/${path}/`} target="_blank" rel="noopener" aria-current={app === api.app ? 'page' : undefined}><b>{name}</b></a>)}</div>
          <h3>Badili akaunti hapa</h3>
          <AccountList onDone={onDone} />
        </Sheet>
      )}
    </>
  );
}

export function DemoPay({ rideId, onDone }: { rideId: string; onDone: () => void }) {
  const api = useApi();
  const pay = useAction((_key, outcome: string) => api.post(`/demo/rides/${rideId}/pay`, { outcome }), { onDone });
  return (
    <section className="demo-box"><div className="apart"><h3>Malipo ya simu ya mfano</h3><span className="demo-tag">Demo</span></div><p className="muted">Inaiga jibu la mtoa huduma wa malipo. Hakuna fedha inayohamishwa.</p>
      <div className="demo-list two"><button type="button" disabled={pay.busy} onClick={() => void pay.run('SUCCESS')}><b>Lipa kiasi sahihi</b></button><button type="button" disabled={pay.busy} onClick={() => void pay.run('WRONG_AMOUNT')}><b>Lipa pungufu</b></button></div>
      <ErrorText error={pay.error} />
    </section>
  );
}
