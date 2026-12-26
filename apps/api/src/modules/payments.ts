import {
  commissionPaidLines, driverPayoutLines, refundLines, settlementLines, type LedgerLine,
} from '@ride/domain';
import type { AppContext } from '../core/app-context';
import { one, transaction, type Db, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { emit, notify } from '../core/records';
import { openCase } from './cases';
import { addEvent, invalidTransition, lockRide, rideRooms, rideView, type Actor } from './ride-core';

interface Posting {
  kind: 'RIDE_SETTLEMENT' | 'REFUND' | 'COMMISSION_PAID' | 'DRIVER_PAYOUT';
  reference: string; lines: LedgerLine[]; rideId?: string; correctsId?: string; reason?: string; createdBy?: string | null; approvedBy?: string;
}

export async function post(db: Db, p: Posting) {
  const tx = (await one(db, `
    INSERT INTO ledger_transactions (kind, reference, ride_id, corrects_id, reason, created_by, approved_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
  [p.kind, p.reference, p.rideId ?? null, p.correctsId ?? null, p.reason ?? null, p.createdBy ?? null, p.approvedBy ?? null]))!;
  for (const l of p.lines) {
    await db.query('INSERT INTO ledger_entries (transaction_id, account, driver_id, debit, credit) VALUES ($1, $2, $3, $4, $5)',
      [tx.id, l.account, l.driverId ?? null, l.debit, l.credit]);
  }
  return tx.id as string;
}

export const lockPayment = async (db: Db, rideId: string) => must(await one(db, 'SELECT * FROM payments WHERE ride_id = $1 FOR UPDATE', [rideId]));

/** Marks a payment as paid and books it. The unique settlement per ride makes a second booking impossible. */
export async function markPaid(db: Db, ride: Row, actor: Actor, data: Record<string, unknown> = {}) {
  const rule = must(await one(db, 'SELECT rule_snapshot FROM quotes WHERE id = $1', [ride.quote_id])).rule_snapshot;
  await db.query(`UPDATE payments SET status = 'PAID', paid_at = coalesce(paid_at, now()), review_reason = NULL WHERE ride_id = $1`, [ride.id]);
  const settled = await one(db, `SELECT 1 FROM ledger_transactions WHERE ride_id = $1 AND kind = 'RIDE_SETTLEMENT'`, [ride.id]);
  if (!settled && ride.final_fare_tzs > 0) {
    await post(db, {
      kind: 'RIDE_SETTLEMENT', reference: `ride:${ride.id}`, rideId: ride.id, createdBy: actor.id,
      lines: settlementLines({ method: ride.payment_method, amountTzs: ride.final_fare_tzs, commissionBps: rule.commission_bps, levyBps: rule.levy_bps, driverId: ride.driver_id }),
    });
  }
  await addEvent(db, ride, 'payment.paid', actor, { amountTzs: ride.final_fare_tzs, method: ride.payment_method, ...data });
  await emit(db, 'payment.updated', rideRooms(ride), { rideId: ride.id });
}

/** Sets the payable amount once the fare is final. Mobile money is then requested through the provider. */
export async function openPayment(db: Db, ride: Row) {
  // In a free trial the fare is shown for comparison only: nobody pays, nothing is booked and nothing is reported.
  if (must(await one(db, 'SELECT free_trial FROM zones WHERE id = $1', [ride.zone_id])).free_trial) {
    await db.query(`
      INSERT INTO payments (ride_id, method, amount_tzs, status) VALUES ($1, 'CASH', $2, 'WAIVED')
      ON CONFLICT (ride_id) DO UPDATE SET amount_tzs = excluded.amount_tzs`, [ride.id, ride.final_fare_tzs]);
    return;
  }
  await db.query(`
    INSERT INTO payments (ride_id, method, amount_tzs, review_reason) VALUES ($1, $2, $3, $4)
    ON CONFLICT (ride_id) DO UPDATE SET amount_tzs = excluded.amount_tzs, review_reason = excluded.review_reason`,
  [ride.id, ride.payment_method, ride.final_fare_tzs, ride.fare_status === 'REVIEW' ? 'FARE_REVIEW' : null]);
  if (ride.payment_method === 'MOBILE' && ride.fare_status === 'FINAL' && ride.final_fare_tzs > 0) {
    await db.query(`INSERT INTO outbox (topic, payload) VALUES ('payment.initiate', $1)`, [JSON.stringify({ rideId: ride.id })]);
  }
  if (ride.fare_status === 'FINAL') {
    await db.query(`INSERT INTO outbox (topic, payload) VALUES ('regulator.trip', $1)`, [JSON.stringify({ rideId: ride.id })]);
  }
}

export async function dispute(db: Db, ride: Row, actor: Actor, reason: string, description: string) {
  await db.query(`UPDATE payments SET status = 'DISPUTED', review_reason = $2 WHERE ride_id = $1`, [ride.id, reason]);
  await openCase(db, { rideId: ride.id, reporterId: actor.id, category: 'PAYMENT', description });
  await addEvent(db, ride, 'payment.disputed', actor, { reason });
  await emit(db, 'payment.updated', rideRooms(ride), { rideId: ride.id });
}

/** Handles a provider callback. Its signature, a direct lookup, the amount and the currency must all agree. */
export async function handlePaymentWebhook(app: AppContext, rawBody: string, signature: string | undefined): Promise<{ outcome: string }> {
  const provider = app.providers.payments;
  const hook = provider.verifyWebhook(rawBody, signature);
  if (!hook) throw new AppError('UNAUTHENTICATED');
  const confirmed = await provider.getTransaction(hook.transactionRef);
  const result = await transaction(app.pool, async (db) => {
    const fresh = await db.query(`INSERT INTO provider_events (provider, provider_event_id, outcome) VALUES ($1, $2, 'RECEIVED') ON CONFLICT DO NOTHING`, [provider.name, hook.eventId]);
    if (!fresh.rowCount) return { outcome: 'DUPLICATE' };
    const found = await one(db, 'SELECT id, ride_id FROM payments WHERE provider_ref = $1', [hook.transactionRef]);
    const finish = async (outcome: string) => {
      await db.query('UPDATE provider_events SET outcome = $3, payment_id = $4 WHERE provider = $1 AND provider_event_id = $2', [provider.name, hook.eventId, outcome, found?.id ?? null]);
      return { outcome };
    };
    if (!found) return finish('UNKNOWN_PAYMENT');
    const ride = await lockRide(db, found.ride_id);
    const payment = await lockPayment(db, ride.id);
    if (payment.status === 'PAID') return finish('ALREADY_PAID');
    if (!confirmed || confirmed.status !== 'SUCCESS' || hook.status !== 'SUCCESS') return finish('NOT_SUCCESSFUL');
    const system: Actor = { role: 'SYSTEM', id: null };
    if (confirmed.amountTzs !== payment.amount_tzs || confirmed.currency !== 'TZS' || confirmed.merchantRef !== ride.code || hook.amountTzs !== confirmed.amountTzs) {
      await db.query(`UPDATE payments SET review_reason = 'AMOUNT_MISMATCH' WHERE id = $1`, [payment.id]);
      await openCase(db, { rideId: ride.id, reporterId: null, category: 'PAYMENT', description: `Mtoa huduma ameripoti ${confirmed.currency} ${confirmed.amountTzs}, tulitarajia TZS ${payment.amount_tzs}.` });
      await addEvent(db, ride, 'payment.review', system, { expectedTzs: payment.amount_tzs, reportedTzs: confirmed.amountTzs });
      await emit(db, 'payment.updated', rideRooms(ride), { rideId: ride.id });
      return finish('AMOUNT_MISMATCH');
    }
    await markPaid(db, ride, system, { providerRef: hook.transactionRef });
    await notify(db, ride.rider_id, 'Malipo yamepokelewa', `Safari ${ride.code} imelipwa.`);
    return finish('PAID');
  });
  app.wake();
  return result;
}

export async function balances(db: Db, driverId: string) {
  return (await one(db, `
    SELECT coalesce(sum(debit - credit) FILTER (WHERE account = 'DRIVER_COMMISSION_RECEIVABLE'), 0)::bigint AS debt,
           coalesce(sum(credit - debit) FILTER (WHERE account = 'DRIVER_PAYABLE'), 0)::bigint AS payable
      FROM ledger_entries WHERE driver_id = $1`, [driverId])) as { debt: number; payable: number };
}

export async function settleDriver(db: Db, s: { driverId: string; kind: 'COMMISSION_PAID' | 'DRIVER_PAYOUT'; amountTzs: number; reference: string; reason: string; by: string }) {
  // The driver row is the lock for this driver's balance.
  must(await one(db, 'SELECT 1 AS ok FROM drivers WHERE user_id = $1 FOR UPDATE', [s.driverId]));
  const b = await balances(db, s.driverId);
  if (s.amountTzs > (s.kind === 'COMMISSION_PAID' ? b.debt : b.payable)) throw new AppError('AMOUNT_EXCEEDS_BALANCE');
  const lines = s.kind === 'COMMISSION_PAID' ? commissionPaidLines(s.driverId, s.amountTzs) : driverPayoutLines(s.driverId, s.amountTzs);
  await post(db, { kind: s.kind, reference: `${s.kind}:${s.reference}`, lines, reason: s.reason, createdBy: s.by });
}

export async function applyRefund(db: Db, ride: Row, adj: Row, approver: string) {
  const rule = must(await one(db, 'SELECT rule_snapshot FROM quotes WHERE id = $1', [ride.quote_id])).rule_snapshot;
  const original = must(await one(db, `SELECT id FROM ledger_transactions WHERE ride_id = $1 AND kind = 'RIDE_SETTLEMENT'`, [ride.id]), 'PAYMENT_NOT_PAYABLE');
  const already = (await one(db, `SELECT coalesce(sum(amount_tzs), 0)::int AS n FROM adjustments WHERE ride_id = $1 AND status = 'APPROVED'`, [ride.id]))!.n;
  if (already + adj.amount_tzs > ride.final_fare_tzs) throw new AppError('AMOUNT_EXCEEDS_BALANCE');
  await post(db, {
    kind: 'REFUND', reference: `refund:${adj.id}`, rideId: ride.id, correctsId: original.id, reason: adj.reason, createdBy: adj.requested_by, approvedBy: approver,
    lines: refundLines({ method: ride.payment_method, amountTzs: adj.amount_tzs, originalTzs: ride.final_fare_tzs, alreadyRefundedTzs: already, commissionBps: rule.commission_bps, levyBps: rule.levy_bps, driverId: ride.driver_id }),
  });
}

export const paymentHandlers = {
  async cashConfirm(c) {
    const ride = await lockRide(c.db, c.params.id);
    if (ride.driver_id !== c.session.userId) throw new AppError('NOT_FOUND');
    if (ride.state !== 'COMPLETED') throw invalidTransition(ride);
    if (ride.fare_status === 'REVIEW') throw new AppError('FARE_UNDER_REVIEW');
    const payment = await lockPayment(c.db, ride.id);
    if (ride.payment_method !== 'CASH' || payment.status !== 'PENDING') throw new AppError('PAYMENT_NOT_PAYABLE', { details: { paymentStatus: payment.status } });
    const actor: Actor = { role: 'DRIVER', id: c.session.userId };
    if (c.body.receivedTzs === ride.final_fare_tzs) {
      await markPaid(c.db, ride, actor);
      await notify(c.db, ride.rider_id, 'Malipo yamethibitishwa', `Dereva amethibitisha kupokea malipo ya safari ${ride.code}.`);
    } else {
      await dispute(c.db, ride, actor, 'CASH_AMOUNT_DIFFERS', `Nauli ni TZS ${ride.final_fare_tzs}, dereva amesema amepokea TZS ${c.body.receivedTzs}.`);
    }
    return rideView(c.app, c.db, ride.id, 'DRIVER', c.session.userId);
  },
} satisfies Partial<Handlers>;
