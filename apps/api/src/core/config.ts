import brand from '../../../../config/brand.json' with { type: 'json' };

export interface Config {
  mode: 'demo' | 'pilot' | 'production';
  port: number;
  host: string;
  databaseUrl: string;
  secret: string;
  brand: { name: string; shortName: string };
  webDist: string | null;
  /** One password in front of a demo that is reachable from outside this machine. */
  demoPassword: string | null;
  allowedOrigins: string[];
  trustProxy: boolean;
  otpTtlS: number;
  otpResendS: number;
  otpMaxPerHour: number;
  requestsPerMinute: number;
  authRequestsPerMinute: number;
  quoteTtlS: number;
  sessionDays: number;
  pinMaxAttempts: number;
  gps: { maxSpeedKmh: number; maxGapSeconds: number; maxAccuracyM: number; maxStartDriftM: number };
  incidentEscalateS: number;
  positionRetentionDays: number;
}

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const problems: string[] = [];
  const need = (name: string) => env[name] || (problems.push(`${name} is required`), '');
  const num = (name: string, fallback: number, min = 0) => {
    const v = env[name] ? Number(env[name]) : fallback;
    if (!Number.isFinite(v) || v < min) problems.push(`${name} must be a number of at least ${min}`);
    return v;
  };
  const mode = need('APP_MODE');
  if (mode && !['demo', 'pilot', 'production'].includes(mode)) problems.push('APP_MODE must be "demo", "pilot" or "production"');
  const secret = need('APP_SECRET');
  if (secret && secret.length < 32) problems.push('APP_SECRET must have at least 32 characters');
  if (mode !== 'demo' && secret.startsWith('demo-')) problems.push('APP_SECRET still holds the demo value');
  const config: Config = {
    mode: mode as Config['mode'],
    port: num('PORT', 4000),
    host: env.HOST || '127.0.0.1',
    databaseUrl: need('DATABASE_URL'),
    secret,
    brand: { name: env.BRAND_NAME || brand.name, shortName: env.BRAND_SHORT_NAME || brand.shortName },
    webDist: env.WEB_DIST || null,
    demoPassword: mode === 'demo' ? env.DEMO_PASSWORD || null : null,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    trustProxy: env.TRUST_PROXY === 'true',
    otpTtlS: num('OTP_TTL_SECONDS', 300, 30),
    otpResendS: num('OTP_RESEND_SECONDS', 30),
    otpMaxPerHour: num('OTP_MAX_PER_HOUR', 5, 1),
    requestsPerMinute: num('REQUESTS_PER_MINUTE', 300, 1),
    authRequestsPerMinute: num('AUTH_REQUESTS_PER_MINUTE', 20, 1),
    quoteTtlS: num('QUOTE_TTL_SECONDS', 300, 10),
    sessionDays: num('SESSION_DAYS', 14, 1),
    pinMaxAttempts: num('PIN_MAX_ATTEMPTS', 5, 1),
    gps: {
      maxSpeedKmh: num('GPS_MAX_SPEED_KMH', 120, 1),
      maxGapSeconds: num('GPS_MAX_GAP_SECONDS', 120, 1),
      maxAccuracyM: num('GPS_MAX_ACCURACY_M', 100, 1),
      maxStartDriftM: num('GPS_MAX_START_DRIFT_M', 500, 1),
    },
    incidentEscalateS: num('INCIDENT_ESCALATE_SECONDS', 120, 1),
    positionRetentionDays: num('POSITION_RETENTION_DAYS', 90, 1),
  };
  // Anyone who reaches a demo can sign in as the owner, so a public address needs the password.
  if (mode === 'demo' && env.TRUST_PROXY === 'true' && (env.DEMO_PASSWORD ?? '').length < 8) problems.push('DEMO_PASSWORD must have at least 8 characters when the demo runs behind a proxy');
  if (problems.length) throw new ConfigError(`Configuration error:\n- ${problems.join('\n- ')}`);
  return config;
}
