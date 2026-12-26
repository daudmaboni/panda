/** Fixed choices and their Swahili names. Kept free of zod so that the phone apps stay small. */
export const RIDER_CANCEL_REASONS = ['CHANGED_MIND', 'WAIT_TOO_LONG', 'WRONG_PLACE', 'PLATE_MISMATCH', 'OTHER'] as const;
export const DRIVER_CANCEL_REASONS = ['RIDER_ABSENT', 'VEHICLE_FAULT', 'UNSAFE', 'TOO_MANY_PASSENGERS', 'OTHER'] as const;
export const CANCEL_REASON_SW: Record<string, string> = {
  CHANGED_MIND: 'Nimebadili mawazo', WAIT_TOO_LONG: 'Nimesubiri sana', WRONG_PLACE: 'Nilikosea mahali', PLATE_MISMATCH: 'Namba ya chombo ni tofauti',
  RIDER_ABSENT: 'Abiria hayupo', VEHICLE_FAULT: 'Chombo kimeharibika', UNSAFE: 'Si salama', TOO_MANY_PASSENGERS: 'Abiria wamezidi', OTHER: 'Sababu nyingine',
};
export const CASE_CATEGORIES = ['EMERGENCY', 'PLATE_MISMATCH', 'SAFETY', 'LOST_ITEM', 'FARE', 'PAYMENT', 'PRIVACY', 'OTHER'] as const;
export const CASE_LABEL_SW: Record<string, string> = {
  EMERGENCY: 'Dharura', PLATE_MISMATCH: 'Namba ya chombo tofauti', SAFETY: 'Usalama', LOST_ITEM: 'Mali iliyopotea', FARE: 'Bei ya safari',
  PAYMENT: 'Malipo', PRIVACY: 'Taarifa zangu binafsi', OPERATIONS: 'Uendeshaji', OTHER: 'Jambo jingine',
};
export const LEDGER_ACCOUNT_SW: Record<string, string> = {
  COMPANY_CASH: 'Fedha za kampuni', PROVIDER_CLEARING: 'Fedha kwa mtoa malipo', DRIVER_PAYABLE: 'Tunadaiwa na madereva', DRIVER_COMMISSION_RECEIVABLE: 'Tunawadai madereva',
  COMMISSION_REVENUE: 'Mapato ya kamisheni', LEVY_EXPENSE: 'Gharama ya tozo', LEVY_PAYABLE: 'Tozo ya kulipa',
};
