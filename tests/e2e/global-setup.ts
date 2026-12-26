import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

/** Tests run against the built demo, the same files `npm run demo` serves, and the built private trial. E2E_SKIP_BUILD=1 reuses the last build. */
export default function setup() {
  if (process.env.E2E_SKIP_BUILD && existsSync('dist/web/rider/index.html') && existsSync('dist-pilot/web/rider/index.html')) return;
  execFileSync(process.execPath, ['scripts/build.mjs', '--demo'], { stdio: 'inherit' });
  execFileSync(process.execPath, ['scripts/build.mjs', '--pilot'], { stdio: 'inherit', env: { ...process.env, BUILD_OUT: 'dist-pilot' } });
}
