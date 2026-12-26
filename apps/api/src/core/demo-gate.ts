import { createHmac } from 'node:crypto';
import express, { type Router } from 'express';
import type { Config } from './config';
import { equal } from './crypto';
import { AppError } from './errors';
import { rateLimiter, readCookie } from './http';

const COOKIE = 'demo_gate';
const TRIES_PER_MINUTE = 10;
const DAYS = 30;

const HOMES = ['/abiria/', '/dereva/', '/admin/'];
const home = (path: unknown) => HOMES.find((h) => typeof path === 'string' && `${path}/`.startsWith(h)) ?? HOMES[0]!;

const page = (name: string, to: string, wrong: boolean) => `<!doctype html><html lang="sw"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${name}</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:#f3f1ff;color:#191b38;font:17px/1.5 system-ui,sans-serif}
form{width:100%;max-width:360px;background:#fff;border-radius:20px;padding:28px}h1{margin:0 0 6px;font-size:26px}p{margin:0 0 20px;color:#60647a}
label{display:block;font-weight:600;margin-bottom:6px}input,button{width:100%;min-height:50px;border-radius:12px;font:inherit}input{border:1.5px solid #8b8fa8;padding:0 14px}
button{margin-top:14px;border:0;background:#4937d5;color:#fff;font-weight:700;cursor:pointer}:focus-visible{outline:3px solid #a79cf5;outline-offset:2px}.wrong{margin:8px 0 0;color:#b3261e}</style></head>
<body><form method="post" action="/demo-gate?to=${to}"><h1>${name}</h1><p>Hii ni demo ya majaribio. Watu, bei na malipo si halisi. Usiandike taarifa zako halisi.</p>
<label for="code">Nenosiri</label><input id="code" name="code" type="password" autocomplete="current-password" required autofocus${wrong ? ' aria-invalid="true" aria-describedby="wrong"' : ''}>${wrong ? '<p class="wrong" id="wrong" role="alert">Nenosiri si sahihi. Jaribu tena.</p>' : ''}
<button>Fungua</button></form></body></html>`;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A demo on a public address lets anyone sign in as anyone, so one shared password stands in front of all of it. */
export function mountDemoGate(web: Router, config: Config) {
  const { demoPassword } = config;
  if (!demoPassword) return;
  const sign = (password: string) => createHmac('sha256', config.secret).update(`demo-gate:${password}`).digest('hex');
  const pass = sign(demoPassword);
  const name = escape(config.brand.name);
  const limit = rateLimiter(TRIES_PER_MINUTE);
  web.post('/demo-gate', express.urlencoded({ extended: false, limit: '2kb' }), (req, res) => {
    limit(req.ip ?? 'unknown');
    res.setHeader('Cache-Control', 'no-store');
    const to = home(req.query.to);
    if (!equal(sign(String(req.body?.code ?? '').trim()), pass)) { res.status(401).send(page(name, to, true)); return; }
    res.append('Set-Cookie', `${COOKIE}=${pass}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86_400}${req.secure ? '; Secure' : ''}`);
    res.redirect(303, to);
  });
  web.use((req, res, next) => {
    if (req.path === '/healthz' || equal(readCookie(req.headers.cookie, COOKIE) ?? '', pass)) { next(); return; }
    if (req.method !== 'GET' || req.path.startsWith('/v1/')) throw new AppError('FORBIDDEN');
    res.setHeader('Cache-Control', 'no-store');
    res.status(401).send(page(name, home(req.path), false));
  });
}
