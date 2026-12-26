import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
export const randomDigits = (n: number) => String(randomInt(10 ** n)).padStart(n, '0');
export const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const key = (secret: string, purpose: string) => Buffer.from(hkdfSync('sha256', secret, '', purpose, 32));
export const mac = (secret: string, purpose: string, value: string) => createHmac('sha256', key(secret, purpose)).update(value).digest('hex');

/** The trip PIN is derived, so the database only ever holds its hash. */
export const derivePin = (secret: string, rideId: string) => String(parseInt(mac(secret, 'trip-pin', rideId).slice(0, 12), 16) % 10_000).padStart(4, '0');
export const pinHash = (secret: string, rideId: string, pin: string) => mac(secret, 'trip-pin-hash', `${rideId}:${pin}`);

export function encrypt(secret: string, plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(secret, 'at-rest'), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}
export function decrypt(secret: string, value: string) {
  const [iv, tag, body] = value.split('.').map((s) => Buffer.from(s, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', key(secret, 'at-rest'), iv!);
  d.setAuthTag(tag!);
  return Buffer.concat([d.update(body!), d.final()]).toString('utf8');
}

/** RFC 6238 with SHA-1, six digits and 30-second steps. The secret is raw bytes in hex. */
export const totpStep = (at = Date.now()) => Math.floor(at / 30_000);
export function totp(secretHex: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', Buffer.from(secretHex, 'hex')).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
