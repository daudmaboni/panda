import type { AppName } from '@ride/contracts';
import { ADMIN_ROLES, maskPhone } from '@ride/domain';
import type { Ctx, Session } from '../core/app-context';
import { decrypt, equal, mac, randomDigits, randomToken, sha256, totp, totpStep } from '../core/crypto';
import { all, one, type Db, type Row } from '../core/db';
import { AppError } from '../core/errors';
import type { Handlers } from '../core/http';
import { audit } from '../core/records';

const MAX_OTP_ATTEMPTS = 5;

const meView = (s: Session) => ({ id: s.userId, name: s.name, phoneMasked: maskPhone(s.phone), app: s.app, roles: s.roles });

async function checkTotp(db: Db, secret: string, userId: string, code: string | undefined): Promise<boolean> {
  const cred = await one(db, 'SELECT * FROM admin_credentials WHERE user_id = $1 FOR UPDATE', [userId]);
  if (!cred || !code) return false;
  const key = decrypt(secret, cred.totp_secret_enc);
  const now = totpStep();
  const step = [now - 1, now, now + 1].find((s) => s > cred.last_used_step && equal(totp(key, s), code));
  if (step === undefined) return false;
  await db.query('UPDATE admin_credentials SET last_used_step = $2 WHERE user_id = $1', [userId, step]);
  return true;
}

const MAX_CODE_ATTEMPTS = 5;
const CODE_LOCK_MINUTES = 15;
export const personalCodeHash = (secret: string, userId: string, code: string) => mac(secret, 'personal-code', `${userId}:${code}`);

async function startSession(c: Ctx, user: Row, app: AppName) {
  const token = randomToken();
  const s = (await one(c.db, `
    INSERT INTO sessions (token_hash, user_id, app, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4)) RETURNING id`,
  [sha256(token), user.id, app, c.app.config.sessionDays]))!;
  const roles = (await all(c.db, 'SELECT role FROM user_roles WHERE user_id = $1', [user.id])).map((r) => r.role);
  const session: Session = { id: s.id, userId: user.id, app, roles, name: user.name, phone: user.phone_e164 };
  if (app === 'admin') await audit({ ...c, session }, { action: 'admin.login', subjectType: 'session', subjectId: s.id });
  c.setSessionCookie(token, app);
  return meView(session);
}

export const authHandlers = {
  async personalLogin(c) {
    if (c.app.config.mode !== 'pilot') throw new AppError('NOT_FOUND');
    const { app, phone, code } = c.body;
    // One answer for every failure, so nobody can find out who takes part.
    const refused = (commit = false) => new AppError('CODE_INVALID', { commit });
    const role = app === 'admin' ? 'OWNER' : app.toUpperCase();
    const user = await one(c.db, `
      SELECT u.*, p.code_hash, p.failed, coalesce(p.locked_until > now(), false) AS locked
        FROM personal_codes p JOIN users u ON u.id = p.user_id JOIN user_roles r ON r.user_id = u.id AND r.role = $1
       WHERE u.status = 'ACTIVE' AND ($1 = 'OWNER' OR u.phone_e164 = $2) ORDER BY u.created_at LIMIT 1 FOR UPDATE OF p`, [role, phone ?? null]);
    if (!user || user.locked) throw refused();
    if (!equal(user.code_hash, personalCodeHash(c.app.config.secret, user.id, code.replace(/[\s-]/g, '')))) {
      // The owner's code is long, so guessing is hopeless and a lock would only let strangers shut the owner out.
      if (app !== 'admin') {
        await c.db.query(`
          UPDATE personal_codes SET failed = CASE WHEN failed + 1 >= $2 THEN 0 ELSE failed + 1 END,
                 locked_until = CASE WHEN failed + 1 >= $2 THEN now() + make_interval(mins => $3) END WHERE user_id = $1`, [user.id, MAX_CODE_ATTEMPTS, CODE_LOCK_MINUTES]);
      }
      throw refused(true);
    }
    await c.db.query('UPDATE personal_codes SET failed = 0, locked_until = NULL WHERE user_id = $1', [user.id]);
    return startSession(c, user, app);
  },

  async otpRequest(c) {
    if (c.app.config.mode === 'pilot') throw new AppError('NOT_FOUND');
    const { phone, app } = c.body;
    const { otpResendS, otpMaxPerHour, otpTtlS, secret, brand } = c.app.config;
    // Serialises requests for one number, so parallel calls cannot get around the limit.
    await c.db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [phone]);
    const recent = await one(c.db, `
      SELECT count(*)::int AS n, coalesce(max(created_at) > clock_timestamp() - make_interval(secs => $2), false) AS too_soon
        FROM otp_challenges WHERE phone_e164 = $1 AND created_at > clock_timestamp() - interval '1 hour'`, [phone, otpResendS]);
    if (recent!.too_soon || recent!.n >= otpMaxPerHour) throw new AppError('RATE_LIMITED');
    const code = randomDigits(6);
    const ch = (await one(c.db, `
      INSERT INTO otp_challenges (phone_e164, app, code_hash, expires_at) VALUES ($1, $2, $3, now() + make_interval(secs => $4)) RETURNING *`,
    [phone, app, '', otpTtlS]))!;
    await c.db.query('UPDATE otp_challenges SET code_hash = $2 WHERE id = $1', [ch.id, mac(secret, 'otp', `${ch.id}:${code}`)]);
    // The answer is the same whether or not the number has an account.
    c.after(() => c.app.providers.sms.send({ to: phone, text: `${brand.name}: namba yako ya kuingia ni ${code}. Usimpe mtu yeyote.`, reference: ch.id }));
    return { challengeId: ch.id, expiresAt: ch.expires_at.toISOString(), resendAt: new Date(ch.created_at.getTime() + otpResendS * 1000).toISOString() };
  },

  async otpVerify(c) {
    const { secret } = c.app.config;
    const ch = await one(c.db, 'SELECT *, expires_at < now() AS expired FROM otp_challenges WHERE id = $1 FOR UPDATE', [c.body.challengeId]);
    if (!ch || ch.expired || ch.consumed_at || ch.attempts >= MAX_OTP_ATTEMPTS) throw new AppError('OTP_INVALID');
    const fail = async (code: 'OTP_INVALID' | 'TOTP_INVALID') => {
      await c.db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = $1', [ch.id]);
      throw new AppError(code, { commit: true });
    };
    if (!equal(ch.code_hash, mac(secret, 'otp', `${ch.id}:${c.body.code}`))) await fail('OTP_INVALID');

    let user = await one(c.db, 'SELECT * FROM users WHERE phone_e164 = $1', [ch.phone_e164]);
    if (ch.app === 'admin') {
      const isAdmin = user && await one(c.db, 'SELECT 1 FROM user_roles WHERE user_id = $1 AND role = ANY($2)', [user.id, ADMIN_ROLES]);
      if (!isAdmin) throw new AppError('FORBIDDEN');
      if (!(await checkTotp(c.db, secret, user!.id, c.body.totp))) await fail('TOTP_INVALID');
    }
    if (user && user.status !== 'ACTIVE') throw new AppError('FORBIDDEN');
    user ??= (await one(c.db, `
      INSERT INTO users (phone_e164) VALUES ($1) ON CONFLICT (phone_e164) DO UPDATE SET phone_e164 = excluded.phone_e164 RETURNING *`, [ch.phone_e164]))!;
    await c.db.query('UPDATE users SET verified_at = coalesce(verified_at, now()) WHERE id = $1', [user.id]);
    if (ch.app !== 'admin') {
      await c.db.query('INSERT INTO user_roles VALUES ($1, $2) ON CONFLICT DO NOTHING', [user.id, ch.app.toUpperCase()]);
      if (ch.app === 'driver') await c.db.query('INSERT INTO drivers (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
    }
    await c.db.query('UPDATE otp_challenges SET consumed_at = now() WHERE id = $1', [ch.id]);
    return startSession(c, user, ch.app);
  },

  async logout(c) {
    await c.db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [c.session.id]);
    c.setSessionCookie(null, c.session.app);
    c.after(() => c.app.realtime.endSession(c.session.id));
    return { ok: true };
  },

  async me(c) { return meView(c.session); },

  async updateMe(c) {
    await c.db.query('UPDATE users SET name = $2 WHERE id = $1', [c.session.userId, c.body.name]);
    return meView({ ...c.session, name: c.body.name });
  },
} satisfies Partial<Handlers>;
