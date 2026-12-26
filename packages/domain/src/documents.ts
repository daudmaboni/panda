export const DRIVER_DOCUMENTS = ['DRIVING_LICENCE', 'IDENTITY', 'COMMERCIAL_PERMIT'] as const;
export const VEHICLE_DOCUMENTS = ['REGISTRATION', 'INSURANCE', 'INSPECTION'] as const;
export const DOCUMENT_TYPES = [...DRIVER_DOCUMENTS, ...VEHICLE_DOCUMENTS] as const;
/** What the owner looks at in person before a private trial. The rest is needed before anyone is charged. */
export const TRIAL_DRIVER_DOCUMENTS = ['DRIVING_LICENCE'] as const;
export const TRIAL_VEHICLE_DOCUMENTS = ['REGISTRATION', 'INSURANCE'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_LABEL_SW: Record<DocumentType, string> = {
  DRIVING_LICENCE: 'Leseni ya udereva', IDENTITY: 'Kitambulisho', COMMERCIAL_PERMIT: 'Idhini ya kibiashara',
  REGISTRATION: 'Usajili wa chombo', INSURANCE: 'Bima', INSPECTION: 'Ukaguzi wa chombo',
};

export const EXPIRY_NOTICE_DAYS = [30, 7, 1] as const;
