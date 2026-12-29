export interface AppConfig {
  nodeEnv: string;
  isLocalDev: boolean;
  isStrictNonDev: boolean;
  isProduction: boolean;
  port: number;
  host: string;
  sqliteDbPath: string;
  uploadDir: string;
  maxUploadSizeBytes: number;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  otpHmacSecret: string;
  jwtAccessExpiresIn: string;
  jwtRefreshExpiresIn: string;
  jwtAccessTtlSeconds: number;
  jwtRefreshTtlSeconds: number;
  otpExpirySeconds: number;
  otpMaxAttempts: number;
  otpSendMaxPerWindow: number;
  otpSendWindowSeconds: number;
  otpDevBypassCode: string | null;
  corsOrigins: string[];
  paymentGateway: string;
  razorpayKeySecret: string;
}

const DEV_ACCESS_SECRET_FALLBACK = 'ekride-dev-access-secret-key-min-32-chars-only-dev';
const DEV_REFRESH_SECRET_FALLBACK = 'ekride-dev-refresh-secret-key-min-32-chars-only-dev';

function isWeakSecret(secret: string | undefined): boolean {
  if (!secret) return true;
  const trimmed = secret.trim();
  if (trimmed.length < 32) return true;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('replace-with') || lower.startsWith('dev-')) return true;
  return false;
}

function parseDurationSeconds(raw: string, fallbackSeconds: number): number {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  const match = /^(\d+)([smhd])$/i.exec(trimmed);
  if (!match) return fallbackSeconds;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  switch (unit) {
    case 's':
      return value;
    case 'm':
      return value * 60;
    case 'h':
      return value * 3600;
    case 'd':
      return value * 86400;
    default:
      return fallbackSeconds;
  }
}

export function loadConfig(): AppConfig {
  const nodeEnv = (process.env.NODE_ENV || 'development').trim().toLowerCase();
  const isLocalDev = nodeEnv === 'development' || nodeEnv === 'test';
  const isStrictNonDev = !isLocalDev;
  const isProduction = nodeEnv === 'production' || isStrictNonDev;

  const envAccessSecret = process.env.JWT_ACCESS_SECRET?.trim();
  const envRefreshSecret = process.env.JWT_REFRESH_SECRET?.trim();

  if (isStrictNonDev) {
    if (isWeakSecret(envAccessSecret)) {
      throw new Error(
        `JWT_ACCESS_SECRET must be at least 32 chars and non-placeholder when NODE_ENV=${nodeEnv}`
      );
    }
    if (isWeakSecret(envRefreshSecret)) {
      throw new Error(
        `JWT_REFRESH_SECRET must be at least 32 chars and non-placeholder when NODE_ENV=${nodeEnv}`
      );
    }
    if (envAccessSecret === envRefreshSecret) {
      throw new Error(
        `JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct when NODE_ENV=${nodeEnv}`
      );
    }
  }

  const jwtAccessSecret = envAccessSecret || DEV_ACCESS_SECRET_FALLBACK;
  const jwtRefreshSecret = envRefreshSecret || DEV_REFRESH_SECRET_FALLBACK;
  const otpHmacSecret = process.env.OTP_HMAC_SECRET?.trim() || jwtAccessSecret;

  const jwtAccessExpiresIn = (process.env.JWT_ACCESS_EXPIRES_IN || '15m').trim();
  const jwtRefreshExpiresIn = (process.env.JWT_REFRESH_EXPIRES_IN || '30d').trim();

  const rawCors =
    process.env.CORS_ORIGIN ||
    'http://localhost:3000,http://localhost:8081,http://localhost:19006';
  const corsOrigins = rawCors
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const rawBypass = process.env.OTP_DEV_BYPASS_CODE?.trim() || '';
  const paymentGateway = (process.env.PAYMENT_GATEWAY || 'mock').trim().toLowerCase();
  const razorpayKeySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();

  return {
    nodeEnv,
    isLocalDev,
    isStrictNonDev,
    isProduction,
    port: Number(process.env.PORT || 4000),
    host: (process.env.HOST || '0.0.0.0').trim(),
    sqliteDbPath: (process.env.SQLITE_DB_PATH || './data/ekride.sqlite').trim(),
    uploadDir: (process.env.LOCAL_UPLOAD_DIR || './uploads').trim(),
    maxUploadSizeBytes: Number(process.env.MAX_UPLOAD_SIZE_MB || 10) * 1024 * 1024,
    jwtAccessSecret,
    jwtRefreshSecret,
    otpHmacSecret,
    jwtAccessExpiresIn,
    jwtRefreshExpiresIn,
    jwtAccessTtlSeconds: parseDurationSeconds(jwtAccessExpiresIn, 900),
    jwtRefreshTtlSeconds: parseDurationSeconds(jwtRefreshExpiresIn, 30 * 86400),
    otpExpirySeconds: Number(process.env.OTP_EXPIRY_SECONDS || 300),
    otpMaxAttempts: Number(process.env.OTP_MAX_ATTEMPTS || 5),
    otpSendMaxPerWindow: Number(process.env.OTP_SEND_MAX_PER_WINDOW || 5),
    otpSendWindowSeconds: Number(process.env.OTP_SEND_WINDOW_SECONDS || 600),
    otpDevBypassCode: isLocalDev && rawBypass ? rawBypass : null,
    corsOrigins,
    paymentGateway,
    razorpayKeySecret,
  };
}
