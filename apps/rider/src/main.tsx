import '@ride/ui/styles.css';
import { boot } from '@ride/ui';
import { RiderApp } from './app';
import { SharedTripPage } from './shared-trip';

boot('rider', (s) => <RiderApp session={s} />, () => {
  // A person who received a trip link has no account, so this page opens before sign-in.
  const token = /^#\/shiriki\/([\w-]+)$/.exec(location.hash)?.[1];
  return token ? <SharedTripPage token={token} /> : null;
});
