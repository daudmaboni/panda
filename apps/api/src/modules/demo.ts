import { createHmac } from 'node:crypto';
import type { Router } from 'express';
import { z } from 'zod';
import { toTzIso } from '@ride/domain';
import type { FakeProviders } from '@ride/providers';
import { DEMO_ACCOUNTS } from '../../../../db/seeds/demo-accounts';
import type { AppContext } from '../core/app-context';
import { equal, totp, totpStep } from '../core/crypto';
import { all, one } from '../core/db';
import { AppError, must } from '../core/errors';
import { tripReport } from '../core/worker';
import { dayRange } from './day';
import { handlePaymentWebhook } from './payments';

const SANDBOX_CLIENT = { id: 'demo-regulator', secret: 'demo-regulator-secret' };
const TOKEN_SECONDS = 600;

/** Controls for the people testing the demo. Loaded only when APP_MODE=demo. */
export function mountDemo(router: Router, app: AppContext, fakes: FakeProviders) {
  router.get('/v1/demo/accounts', (_req, res) => {
    res.json({ items: DEMO_ACCOUNTS.map(({ id, phone, name, app: a, note, near }) => ({ id, phone, name, app: a, note, near })) });
  });

  router.get('/v1/demo/codes', async (req, res) => {
    const phone = String(req.query.phone ?? '');
    const sms = fakes.sms.inbox.find((m) => m.to === phone);
    const account = DEMO_ACCOUNTS.find((a) => a.phone === phone);
    let second: string | null = null;
    if (account?.totpSecret) {
      const used = (await one(app.pool, 'SELECT last_used_step FROM admin_credentials WHERE user_id = $1', [account.id]))?.last_used_step ?? 0;
      second = totp(account.totpSecret, Math.max(totpStep(), used + 1));
    }
    res.json({ otp: sms?.text.match(/\d{6}/)?.[0] ?? null, totp: second });
  });

  router.post('/v1/demo/rides/:id/pay', async (req, res) => {
    const { outcome } = z.object({ outcome: z.enum(['SUCCESS', 'WRONG_AMOUNT']) }).parse(req.body);
    const id = z.uuid().parse(req.params.id);
    const r = must(await one(app.pool, `SELECT r.code, p.amount_tzs FROM rides r JOIN payments p ON p.ride_id = r.id WHERE r.id = $1 AND p.method = 'MOBILE' AND p.provider_ref IS NOT NULL`, [id]), 'PAYMENT_NOT_PAYABLE');
    const hook = fakes.payments.simulateCustomerPayment(r.code, outcome === 'SUCCESS' ? r.amount_tzs : Math.max(1, r.amount_tzs - 500));
    res.json(await handlePaymentWebhook(app, hook.rawBody, hook.signature));
  });

  // A pull-style regulator sandbox shaped after the 2022 LATRA guide: OAuth client credentials, date filter, local time.
  const sign = (exp: number) => createHmac('sha256', `${app.config.secret}:sandbox`).update(String(exp)).digest('hex');
  router.post('/v1/sandbox/regulator/token', (req, res) => {
    const b = req.body ?? {};
    if (b.grant_type !== 'client_credentials' || b.client_id !== SANDBOX_CLIENT.id || b.client_secret !== SANDBOX_CLIENT.secret) throw new AppError('UNAUTHENTICATED');
    const exp = Math.floor(Date.now() / 1000) + TOKEN_SECONDS;
    res.json({ access_token: `${exp}.${sign(exp)}`, token_type: 'Bearer', expires_in: TOKEN_SECONDS });
  });
  router.get('/v1/sandbox/regulator/trips', async (req, res) => {
    const [exp, sig] = (req.header('authorization') ?? '').replace(/^Bearer /, '').split('.');
    if (!exp || !sig || Number(exp) * 1000 < Date.now() || !equal(sig, sign(Number(exp)))) throw new AppError('UNAUTHENTICATED');
    const q = z.object({ start: z.iso.date(), end: z.iso.date() }).parse(req.query);
    const from = dayRange(q.start).from;
    const to = dayRange(q.end).to;
    const rows = await all(app.pool, `SELECT id FROM rides WHERE state = 'COMPLETED' AND fare_status = 'FINAL' AND completed_at >= $1 AND completed_at < $2 ORDER BY completed_at LIMIT 1000`, [from, to]);
    res.json({ start: toTzIso(from), end: toTzIso(to), count: rows.length, trips: await Promise.all(rows.map((r) => tripReport(app.pool, r.id))) });
  });
}
