import { applyBps, splitFare } from './fare';

export const LEDGER_ACCOUNTS = [
  'COMPANY_CASH', 'PROVIDER_CLEARING', 'DRIVER_COMMISSION_RECEIVABLE', 'DRIVER_PAYABLE',
  'COMMISSION_REVENUE', 'LEVY_EXPENSE', 'LEVY_PAYABLE',
] as const;
export type LedgerAccount = (typeof LEDGER_ACCOUNTS)[number];
export interface LedgerLine { account: LedgerAccount; driverId?: string; debit: number; credit: number }
export type PaymentMethod = 'CASH' | 'MOBILE';

const dr = (account: LedgerAccount, amount: number, driverId?: string): LedgerLine => ({ account, driverId, debit: amount, credit: 0 });
const cr = (account: LedgerAccount, amount: number, driverId?: string): LedgerLine => ({ account, driverId, debit: 0, credit: amount });
const nonZero = (lines: LedgerLine[]) => lines.filter((l) => l.debit + l.credit > 0);

export function assertBalanced(lines: LedgerLine[]): LedgerLine[] {
  const debit = lines.reduce((s, l) => s + l.debit, 0);
  const credit = lines.reduce((s, l) => s + l.credit, 0);
  if (debit !== credit || debit === 0) throw new Error(`Unbalanced ledger transaction: ${debit} / ${credit}`);
  return lines;
}

interface Settlement { method: PaymentMethod; amountTzs: number; commissionBps: number; levyBps: number; driverId: string }

/**
 * Agency view of a paid fare. Cash stays with the driver, so the company only books what the driver owes it.
 * Mobile money reaches the provider, so the driver's share becomes a payable.
 */
export function settlementLines(s: Settlement): LedgerLine[] {
  const { commissionTzs, driverTzs } = splitFare(s.amountTzs, s.commissionBps);
  const levy = applyBps(s.amountTzs, s.levyBps);
  const main = s.method === 'CASH'
    ? [dr('DRIVER_COMMISSION_RECEIVABLE', commissionTzs, s.driverId), cr('COMMISSION_REVENUE', commissionTzs)]
    : [dr('PROVIDER_CLEARING', s.amountTzs), cr('DRIVER_PAYABLE', driverTzs, s.driverId), cr('COMMISSION_REVENUE', commissionTzs)];
  return assertBalanced(nonZero([...main, dr('LEVY_EXPENSE', levy), cr('LEVY_PAYABLE', levy)]));
}

/**
 * Refund of part or all of a paid fare. `alreadyRefundedTzs` keeps rounding exact, so that a chain of partial
 * refunds reverses precisely the commission and levy that were booked.
 */
export function refundLines(s: Settlement & { originalTzs: number; alreadyRefundedTzs: number }): LedgerLine[] {
  const before = s.originalTzs - s.alreadyRefundedTzs;
  const after = before - s.amountTzs;
  if (s.amountTzs <= 0 || after < 0) throw new RangeError('Refund exceeds the paid fare');
  const commission = splitFare(before, s.commissionBps).commissionTzs - splitFare(after, s.commissionBps).commissionTzs;
  const levy = applyBps(before, s.levyBps) - applyBps(after, s.levyBps);
  const main = s.method === 'CASH'
    ? [dr('COMMISSION_REVENUE', commission), cr('DRIVER_COMMISSION_RECEIVABLE', commission, s.driverId)]
    : [dr('DRIVER_PAYABLE', s.amountTzs - commission, s.driverId), dr('COMMISSION_REVENUE', commission), cr('PROVIDER_CLEARING', s.amountTzs)];
  return nonZero([...main, dr('LEVY_PAYABLE', levy), cr('LEVY_EXPENSE', levy)]);
}

export const commissionPaidLines = (driverId: string, amount: number) =>
  assertBalanced([dr('COMPANY_CASH', amount), cr('DRIVER_COMMISSION_RECEIVABLE', amount, driverId)]);

export const driverPayoutLines = (driverId: string, amount: number) =>
  assertBalanced([dr('DRIVER_PAYABLE', amount, driverId), cr('PROVIDER_CLEARING', amount)]);
