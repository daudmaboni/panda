import { lazy, StrictMode, Suspense, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { AppName, Me } from '@ride/contracts';
import { Brand } from './art';
import { Api } from './client';
import { ApiContext, useSession } from './hooks';
import { Button, Empty, OfflineBar, Skeleton, Toasts } from './kit';
import { Login } from './login';

export const DemoSwitcher = import.meta.env.VITE_DEMO === 'true' ? lazy(() => import('./demo').then((m) => ({ default: m.DemoSwitcher }))) : null;
export const DemoPay = import.meta.env.VITE_DEMO === 'true' ? lazy(() => import('./demo').then((m) => ({ default: m.DemoPay }))) : null;

export interface Signed { me: Me; setMe: (m: Me | null) => void; signOut: () => Promise<void> }

export function Header({ session, suffix, children }: { session: Signed | null; suffix?: string; children?: ReactNode }) {
  return (
    <header className="top"><Brand suffix={suffix} /><div className="top-right">{children}{session && DemoSwitcher && <Suspense><DemoSwitcher me={session.me} onDone={session.setMe} /></Suspense>}</div></header>
  );
}

function Root({ api, open, children }: { api: Api; open?: () => ReactNode; children: (s: Signed) => ReactNode }) {
  const s = useSession(api);
  const [publicView] = useState(() => open?.());
  if (publicView) return <>{publicView}</>;
  if (s.failed) return <main className="login"><div className="login-card"><Brand /><Empty title="Hatujafikia seva"><p>Kagua mtandao wako kisha ujaribu tena.</p><Button onClick={s.retry}>Jaribu tena</Button></Empty></div></main>;
  if (s.me === undefined) return <main className="login"><div className="login-card"><Brand /><Skeleton /></div></main>;
  if (s.me === null) return <><OfflineBar /><Login onDone={s.setMe} /></>;
  // A new account gets a fresh tree, so nothing from the previous person stays on screen.
  return <div key={s.me.id} className="app"><OfflineBar />{children({ me: s.me, setMe: s.setMe, signOut: s.signOut })}</div>;
}

export function boot(app: AppName, view: (s: Signed) => ReactNode, open?: () => ReactNode) {
  const api = new Api(app);
  document.title = `${__BRAND__.name}${app === 'driver' ? ' · Dereva' : app === 'admin' ? ' · Uendeshaji' : ''}`;
  createRoot(document.getElementById('root')!).render(
    <StrictMode><ApiContext.Provider value={api}><Toasts><Root api={api} open={open}>{view}</Root></Toasts></ApiContext.Provider></StrictMode>,
  );
  if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => { /* the app works without it, only reloads need a network */ });
}
