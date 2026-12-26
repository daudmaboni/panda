export const ADMIN_ROLES = ['OWNER', 'OPS', 'REVIEWER', 'DISPATCHER', 'ACCOUNTANT'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
export type Role = 'RIDER' | 'DRIVER' | AdminRole;

export const ROLE_LABEL_SW: Record<Role, string> = {
  RIDER: 'Abiria', DRIVER: 'Dereva', OWNER: 'Mmiliki', OPS: 'Uendeshaji', REVIEWER: 'Mhakiki', DISPATCHER: 'Mhudumu wa zamu', ACCOUNTANT: 'Mhasibu',
};

export const PERMISSIONS = {
  'people.manage': ['OWNER'],
  'metrics.read': ['OWNER', 'OPS'],
  'drivers.read': ['OWNER', 'OPS', 'REVIEWER'],
  'drivers.review': ['REVIEWER'],
  'shifts.write': ['OPS'],
  'rides.read': ['OWNER', 'OPS', 'DISPATCHER'],
  'rides.intervene': ['OPS', 'DISPATCHER'],
  'finance.read': ['OWNER', 'ACCOUNTANT'],
  'finance.write': ['ACCOUNTANT'],
  'finance.approve': ['OWNER'],
  'fares.read': ['OWNER', 'REVIEWER', 'OPS'],
  'fares.propose': ['OWNER'],
  'fares.approve': ['REVIEWER'],
  'zones.write': ['OWNER'],
  'cases.handle': ['OPS', 'DISPATCHER'],
  'audit.read': ['OWNER', 'OPS'],
  'regulator.read': ['OWNER', 'OPS'],
} as const satisfies Record<string, readonly AdminRole[]>;
export type Permission = keyof typeof PERMISSIONS;

export const hasPermission = (roles: readonly string[], p: Permission) =>
  (PERMISSIONS[p] as readonly string[]).some((r) => roles.includes(r));
