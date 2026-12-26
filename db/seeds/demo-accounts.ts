/** Invented people. The +255 60… numbers are placeholders and must never receive a message. */
export interface DemoAccount { id: string; phone: string; name: string; app: 'rider' | 'driver' | 'admin'; roles: string[]; note: string; totpSecret?: string; /** Where the demo GPS puts this driver first. */ near?: string }

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const phone = (n: number) => `+255600000${String(n).padStart(3, '0')}`;
const secret = (n: number) => String(n).padStart(2, '0').repeat(20);

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { id: id(1), phone: phone(1), name: 'Neema Mfano', app: 'rider', roles: ['RIDER'], note: 'Abiria' },
  { id: id(2), phone: phone(2), name: 'Baraka Mfano', app: 'rider', roles: ['RIDER'], note: 'Abiria wa pili' },
  { id: id(11), phone: phone(11), name: 'Amani Mfano', app: 'driver', roles: ['DRIVER'], note: 'Boda DEMO 001', near: 'Stendi ya Zamani' },
  { id: id(12), phone: phone(12), name: 'Zawadi Mfano', app: 'driver', roles: ['DRIVER'], note: 'Boda DEMO 002, mshindani wa Amani', near: 'Soko la Matola' },
  { id: id(13), phone: phone(13), name: 'Juma Mfano', app: 'driver', roles: ['DRIVER'], note: 'Bajaji DEMO 003', near: 'Soko la Matola' },
  { id: id(14), phone: phone(14), name: 'Rehema Mfano', app: 'driver', roles: ['DRIVER'], note: 'Bajaji DEMO 004', near: 'Mazwi' },
  { id: id(15), phone: phone(15), name: 'Elia Mfano', app: 'driver', roles: ['DRIVER'], note: 'Anasubiri kuhakikiwa', near: 'Chanji' },
  { id: id(16), phone: phone(16), name: 'Fatuma Mfano', app: 'driver', roles: ['DRIVER'], note: 'Bima ya chombo imeisha', near: 'Katandala' },
  { id: id(21), phone: phone(21), name: 'Mmiliki Mfano', app: 'admin', roles: ['OWNER'], note: 'Mmiliki', totpSecret: secret(21) },
  { id: id(22), phone: phone(22), name: 'Uendeshaji Mfano', app: 'admin', roles: ['OPS'], note: 'Uendeshaji', totpSecret: secret(22) },
  { id: id(23), phone: phone(23), name: 'Mhakiki Mfano', app: 'admin', roles: ['REVIEWER'], note: 'Mhakiki', totpSecret: secret(23) },
  { id: id(24), phone: phone(24), name: 'Mhudumu Mfano', app: 'admin', roles: ['DISPATCHER'], note: 'Mhudumu wa zamu', totpSecret: secret(24) },
  { id: id(25), phone: phone(25), name: 'Mhasibu Mfano', app: 'admin', roles: ['ACCOUNTANT'], note: 'Mhasibu', totpSecret: secret(25) },
];
export const DEMO_ID = { owner: id(21), ops: id(22), reviewer: id(23), dispatcher: id(24), accountant: id(25) };
