import { ERRORS, type ErrorCode } from '@ride/contracts';

export class AppError extends Error {
  readonly status: number;
  readonly commit: boolean;
  readonly details?: Record<string, unknown>;
  constructor(readonly code: ErrorCode, opts: { details?: Record<string, unknown>; commit?: boolean; message?: string } = {}) {
    super(opts.message ?? ERRORS[code][1]);
    this.status = ERRORS[code][0];
    this.commit = opts.commit ?? false;
    this.details = opts.details;
  }
}

export function must<T>(value: T | undefined | null, code: ErrorCode = 'NOT_FOUND'): T {
  if (value === undefined || value === null) throw new AppError(code);
  return value;
}
