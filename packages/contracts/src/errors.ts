import { z } from 'zod';

/** Every error a client can receive: HTTP status and Swahili text. */
export const ERRORS = {
  VALIDATION: [422, 'Taarifa ulizoingiza si sahihi. Kagua na ujaribu tena.'],
  UNAUTHENTICATED: [401, 'Ingia kwenye akaunti yako kwanza.'],
  FORBIDDEN: [403, 'Huna ruhusa ya kufanya hili.'],
  NOT_FOUND: [404, 'Hatukupata ulichotafuta.'],
  RATE_LIMITED: [429, 'Umejaribu mara nyingi. Subiri kidogo kisha ujaribu tena.'],
  INTERNAL: [500, 'Hitilafu imetokea upande wetu. Jaribu tena.'],
  IDEMPOTENCY_KEY_REQUIRED: [422, 'Ombi halina ufunguo wa kuzuia marudio.'],
  IDEMPOTENCY_CONFLICT: [409, 'Ufunguo huu umetumika kwa ombi tofauti.'],
  OTP_INVALID: [401, 'Namba ya kuthibitisha si sahihi au imeisha muda.'],
  CODE_INVALID: [401, 'Namba ya simu au namba ya siri si sahihi. Ukikosea mara 5, subiri dakika 15.'],
  TOTP_INVALID: [401, 'Namba ya hatua ya pili si sahihi.'],
  SAME_PLACE: [422, 'Unakotoka na unakoenda ni sehemu ileile. Chagua sehemu nyingine.'],
  OUTSIDE_ZONE: [422, 'Sehemu hii iko nje ya eneo la huduma kwa sasa.'],
  NO_ROAD: [422, 'Hatukupata njia ya barabara hadi hapo. Sogeza pini karibu na barabara.'],
  SEATS_EXCEEDED: [422, 'Idadi ya abiria inazidi uwezo wa chombo hiki.'],
  NO_FARE_RULE: [409, 'Bei ya eneo hili bado haijaidhinishwa.'],
  QUOTE_EXPIRED: [409, 'Bei hii imeisha muda. Thibitisha bei mpya.'],
  QUOTE_USED: [409, 'Bei hii tayari imetumika kwa safari nyingine.'],
  RIDE_ACTIVE: [409, 'Tayari una safari inayoendelea.'],
  INVALID_TRANSITION: [409, 'Hali ya safari imebadilika. Tumeonyesha hali ya sasa.'],
  VERSION_CONFLICT: [409, 'Safari imebadilika kabla ombi lako halijafika.'],
  OFFER_TAKEN: [409, 'Dereva mwingine ametangulia kukubali safari hii.'],
  OFFER_EXPIRED: [409, 'Muda wa ombi hili umeisha.'],
  DRIVER_BUSY: [409, 'Maliza safari uliyonayo kwanza.'],
  DRIVER_NOT_ELIGIBLE: [409, 'Huwezi kupokea safari kwa sasa. Kagua mambo yanayokosekana.'],
  VEHICLE_IN_USE: [409, 'Chombo hiki kinatumiwa na dereva mwingine sasa.'],
  NOT_NEAR_PICKUP: [409, 'Bado hujafika karibu na abiria. Sogea karibu au wasiliana na msaada.'],
  GPS_UNRELIABLE: [409, 'GPS yako haijasasishwa. Subiri isome mahali ulipo au wasiliana na msaada.'],
  PIN_INVALID: [422, 'PIN si sahihi. Muulize abiria tena.'],
  PIN_LOCKED: [409, 'PIN imekosewa mara nyingi. Wasiliana na msaada ili ifunguliwe.'],
  ALREADY_RATED: [409, 'Tayari umetoa tathmini ya safari hii.'],
  PAYMENT_NOT_PAYABLE: [409, 'Malipo ya safari hii hayawezi kubadilishwa kwa sasa.'],
  FARE_UNDER_REVIEW: [409, 'Nauli inahakikiwa. Usipokee fedha hadi ithibitishwe.'],
  VEHICLE_CHECK_FAILED: [409, 'Uhakiki wa chombo haujathibitishwa. Chombo hakiwezi kupitishwa.'],
  DOCUMENTS_INCOMPLETE: [409, 'Nyaraka zinazohitajika hazijakamilika.'],
  SECOND_PERSON_REQUIRED: [403, 'Aliyependekeza hawezi kuidhinisha. Anahitajika mtu wa pili.'],
  FARE_OUTSIDE_CAPS: [422, 'Viwango viko nje ya mipaka iliyowekwa kwa eneo hili.'],
  AMOUNT_EXCEEDS_BALANCE: [422, 'Kiasi kinazidi salio lililopo.'],
  DUPLICATE: [409, 'Taarifa hii tayari ipo kwenye mfumo.'],
  SHARE_EXPIRED: [404, 'Kiungo hiki kimeisha muda.'],
} as const satisfies Record<string, readonly [number, string]>;
export type ErrorCode = keyof typeof ERRORS;

export const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    retryable: z.boolean(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof errorSchema>;
