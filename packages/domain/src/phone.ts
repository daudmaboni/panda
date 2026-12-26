/** Normalises Tanzanian mobile numbers (06…, 07…, 255…, +255…) to E.164, or returns null. */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/[\s().-]/g, '');
  const m = /^(?:\+?255|0)([67]\d{8})$/.exec(digits);
  return m ? `+255${m[1]}` : null;
}

export const maskPhone = (e164: string) => `${e164.slice(0, 6)}•••••${e164.slice(-2)}`;
