import { createHash } from 'node:crypto';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite';
import brandFile from './config/brand.json' with { type: 'json' };

const root = import.meta.dirname;
const APPS = { rider: ['abiria', 5173], driver: ['dereva', 5174], admin: ['admin', 5175] } as const;
type App = keyof typeof APPS;

/** Name and colours come from config/brand.json. BRAND_NAME and BRAND_SHORT_NAME win over the file. */
function brandOf(mode: string) {
  const env = loadEnv(mode, root, 'BRAND_');
  return { ...brandFile, name: env.BRAND_NAME || brandFile.name, shortName: env.BRAND_SHORT_NAME || brandFile.shortName };
}

const TITLE: Record<App, string> = { rider: '', driver: ' · Dereva', admin: ' · Uendeshaji' };

/** Page head, web-app manifest and a small service worker, so that a reload without a network still opens the app. */
function shell(app: App, brand: ReturnType<typeof brandOf>): Plugin {
  const base = `/${APPS[app][0]}/`;
  const c = brand.colors;
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="${app === 'rider' ? c.primary : c.ink}"/><path d="M16 45 27 24h17L33 45" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" stroke-width="8"/><circle cx="44" cy="23" r="8" fill="${c.accent}"/></svg>`;
  const manifest = JSON.stringify({
    name: brand.name + TITLE[app], short_name: brand.shortName, lang: 'sw', start_url: base, scope: base, display: 'standalone', background_color: '#ffffff', theme_color: c.primary,
    icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  });
  const css = `:root{--primary:${c.primary};--primary-dark:${c.primaryDark};--accent:${c.accent};--ink:${c.ink};--soft:${c.soft}}`;
  return {
    name: 'ride-shell',
    transformIndexHtml: () => [
      { tag: 'title', children: brand.name + TITLE[app], injectTo: 'head' },
      { tag: 'meta', attrs: { name: 'theme-color', content: c.primary }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'icon', href: `${base}icon.svg`, type: 'image/svg+xml' }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'manifest', href: `${base}manifest.webmanifest` }, injectTo: 'head' },
      { tag: 'style', children: css, injectTo: 'head-prepend' },
    ],
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === `${base}icon.svg`) return res.setHeader('Content-Type', 'image/svg+xml').end(icon);
        if (req.url === `${base}manifest.webmanifest`) return res.setHeader('Content-Type', 'application/manifest+json').end(manifest);
        next();
      });
    },
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const version = createHash('sha256').update(files.join('|')).digest('hex').slice(0, 12);
      this.emitFile({ type: 'asset', fileName: 'icon.svg', source: icon });
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest });
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const CACHE = '${app}-${version}';
const BASE = '${base}';
const FILES = ${JSON.stringify(files.filter((f) => f !== 'index.html'))}.map((f) => BASE + f);
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll([BASE, ...FILES])).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('${app}-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Only the app's own files are cached. Rides, prices and personal data always come from the server.
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(BASE)) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(BASE, copy)); } return r; }).catch(() => caches.match(BASE)));
  } else e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request)));
});
` });
    },
  };
}

export const appConfig = (app: App) => defineConfig(({ mode, command }) => {
  // Demo tools exist while developing and in `npm run build:demo`. An .env file cannot switch them on by accident.
  const demo = command === 'serve' || process.env.VITE_DEMO === 'true';
  const brand = brandOf(mode);
  const [path, port] = APPS[app];
  const api: ProxyOptions = { target: process.env.API_URL ?? 'http://127.0.0.1:4000' };
  // In development the rider server also passes on the other two apps, so one address opens all three.
  const others = app === 'rider' ? Object.fromEntries((['driver', 'admin'] as const).map((a) => [`/${APPS[a][0]}/`, { target: `http://127.0.0.1:${APPS[a][1]}`, ws: true }])) : {};
  return {
    base: `/${path}/`,
    envDir: root,
    plugins: [react(), shell(app, brand)],
    define: { 'import.meta.env.VITE_DEMO': JSON.stringify(String(demo)), __BRAND__: JSON.stringify({ name: brand.name, shortName: brand.shortName, tagline: brand.tagline, regionLabel: brand.regionLabel }) },
    build: { outDir: `${root}/${process.env.BUILD_OUT || 'dist'}/web/${app}`, emptyOutDir: true, target: 'es2022' },
    server: { host: '127.0.0.1', port, strictPort: true, proxy: { '/v1': api, '/socket.io': { ...api, ws: true }, ...others } },
  };
});
