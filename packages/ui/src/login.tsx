import { lazy, Suspense, useState, type FormEvent } from 'react';
import type { AppName, Me } from '@ride/contracts';
import { normalizePhone } from '@ride/domain';
import { useAction, useApi, useSecondsLeft, useStored } from './hooks';
import { Brand } from './art';
import { Button, ErrorText, Field } from './kit';

interface Challenge { challengeId: string; expiresAt: string; resendAt: string; phone: string }
/** The whole demo module is dropped from builds that are not demo builds. */
export const DEMO = import.meta.env.VITE_DEMO === 'true';
/** The private trial: codes are handed over in person and no trip is paid for. */
export const PILOT = import.meta.env.VITE_PILOT === 'true';
// The condition is written out at every lazy import, because only then does the bundler drop the demo file.
const DemoAccounts = import.meta.env.VITE_DEMO === 'true' ? lazy(() => import('./demo').then((m) => ({ default: m.DemoAccounts }))) : null;

const INTRO: Record<AppName, [string, string]> = {
  rider: ['Karibu', 'Ingia kwa namba ya simu uombe bodaboda au bajaji.'],
  driver: ['Karibu dereva', 'Ingia kwa namba ya simu uanze zamu yako.'],
  admin: ['Dawati la uendeshaji', 'Ingia kwa namba ya simu na namba ya hatua ya pili.'],
};

/** There is no SMS in the private trial, so each person signs in with the code the owner gave them. */
function PersonalLogin({ onDone }: { onDone: (me: Me) => void }) {
  const api = useApi();
  const owner = api.app === 'admin';
  const [phone, setPhone] = useStored('login:phone', '');
  const [code, setCode] = useState('');
  const normal = normalizePhone(phone);
  const enter = useAction((_key) => api.post<Me>('/auth/personal', { app: api.app, code, ...(owner ? {} : { phone }) }), { onDone });
  return (
    <main className="login">
      <div className="login-card">
        <Brand suffix={api.app === 'driver' ? 'Dereva' : owner ? 'Uendeshaji' : undefined} />
        <div><h1>{INTRO[api.app][0]}</h1><p className="muted">{owner ? 'Weka namba ya siri ya mmiliki.' : 'Hili ni jaribio la faragha. Ingia kwa namba ya simu na namba ya siri uliyopewa.'}</p></div>
        <form onSubmit={(e) => { e.preventDefault(); void enter.run(); }} noValidate>
          {!owner && <Field label="Namba ya simu" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} />}
          <Field label="Namba ya siri" type={owner ? 'password' : 'text'} inputMode={owner ? 'text' : 'numeric'} autoComplete="current-password" maxLength={64} value={code} onChange={(e) => setCode(e.target.value)} hint={owner ? undefined : 'Tarakimu 8. Usimpe mtu mwingine.'} />
          <Button type="submit" busy={enter.busy} disabled={code.replace(/[\s-]/g, '').length < 8 || (!owner && !normal)}>Ingia</Button>
          <ErrorText error={enter.error} />
        </form>
      </div>
    </main>
  );
}

export function Login(props: { onDone: (me: Me) => void }) { return PILOT ? <PersonalLogin {...props} /> : <SmsLogin {...props} />; }

function SmsLogin({ onDone }: { onDone: (me: Me) => void }) {
  const api = useApi();
  const [phone, setPhone] = useStored('login:phone', '');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState('');
  const [totp, setTotp] = useState('');
  const wait = useSecondsLeft(challenge?.resendAt);
  const left = useSecondsLeft(challenge?.expiresAt);
  const normal = normalizePhone(phone);

  const ask = useAction((_key) => api.post<Challenge>('/auth/otp/request', { phone, app: api.app }), { onDone: (c) => { setChallenge({ ...c, phone: normal! }); setCode(''); } });
  const verify = useAction((_key) => api.post<Me>('/auth/otp/verify', { challengeId: challenge!.challengeId, code, ...(api.app === 'admin' ? { totp } : {}) }), { onDone });
  const submit = (e: FormEvent) => { e.preventDefault(); void (challenge ? verify.run() : ask.run()); };

  const [title, text] = INTRO[api.app];
  return (
    <main className="login">
      <div className="login-card">
        <Brand suffix={api.app === 'driver' ? 'Dereva' : api.app === 'admin' ? 'Uendeshaji' : undefined} />
        <div><h1>{challenge ? 'Weka namba uliyotumiwa' : title}</h1><p className="muted">{challenge ? `Tumetuma tarakimu 6 kwa ${challenge.phone}. Hii si PIN ya safari.` : text}</p></div>
        <form onSubmit={submit} noValidate>
          {!challenge ? (
            <>
              <Field label="Namba ya simu" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} error={ask.error?.fields.phone} hint={normal ? `Tutatumia ${normal}` : 'Anza na 07 au 06.'} />
              <Button type="submit" busy={ask.busy} disabled={!normal}>Nitumie namba ya kuingia</Button>
              <ErrorText error={ask.error?.fields.phone ? null : ask.error} />
            </>
          ) : (
            <>
              <Field label="Namba ya kuingia" className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} hint={left > 0 ? `Inaisha baada ya ${left >= 60 ? `dakika ${Math.ceil(left / 60)}` : `sekunde ${left}`}.` : 'Imeisha muda. Omba nyingine.'} />
              {api.app === 'admin' && <Field label="Namba ya hatua ya pili" className="code" inputMode="numeric" autoComplete="off" maxLength={6} value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))} hint="Kutoka kwenye app yako ya uthibitishaji." />}
              <Button type="submit" busy={verify.busy} disabled={code.length !== 6 || (api.app === 'admin' && totp.length !== 6)}>Ingia</Button>
              <ErrorText error={verify.error ?? ask.error} />
              <div className="apart">
                <button type="button" className="link" onClick={() => { setChallenge(null); verify.clear(); }}>Badili namba</button>
                <button type="button" className="link" disabled={wait > 0 || ask.busy} onClick={() => void ask.run()}>{wait > 0 ? `Tuma tena baada ya ${wait}` : 'Tuma tena'}</button>
              </div>
            </>
          )}
        </form>
        {DemoAccounts && <Suspense><DemoAccounts onDone={onDone} /></Suspense>}
      </div>
    </main>
  );
}
