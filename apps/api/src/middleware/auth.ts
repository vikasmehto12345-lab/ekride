import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@ekride/shared';
import type { AppConfig } from '../config';
import type { AppContext } from '../context';
import { forbidden, tooManyRequests, unauthorized } from '../errors';

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  phone: string;
  countryCode: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

interface AccessJwtPayload {
  sub: string;
  role: UserRole;
  phone: string;
  countryCode: string;
  type: 'access';
}

interface RefreshJwtPayload {
  sub: string;
  jti: string;
  type: 'refresh';
}

export function hashSecret(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hmacOtp(
  countryCode: string,
  phone: string,
  otpCode: string,
  secret: string
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${countryCode}:${phone}:${otpCode}`)
    .digest('hex');
}

export function safeTimingEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signAccessToken(user: AuthenticatedUser, config: AppConfig): string {
  const payload: AccessJwtPayload = {
    sub: user.id,
    role: user.role,
    phone: user.phone,
    countryCode: user.countryCode,
    type: 'access',
  };
  return jwt.sign(payload, config.jwtAccessSecret, {
    expiresIn: config.jwtAccessExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function signRefreshToken(userId: string, tokenId: string, config: AppConfig): string {
  const payload: RefreshJwtPayload = {
    sub: userId,
    jti: tokenId,
    type: 'refresh',
  };
  return jwt.sign(payload, config.jwtRefreshSecret, {
    expiresIn: config.jwtRefreshExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string, config: AppConfig): AuthenticatedUser {
  try {
    const decoded = jwt.verify(token, config.jwtAccessSecret) as AccessJwtPayload;
    if (decoded.type !== 'access' || !decoded.sub || !decoded.role) {
      throw unauthorized('Invalid access token', 'INVALID_TOKEN');
    }
    return {
      id: decoded.sub,
      role: decoded.role,
      phone: decoded.phone,
      countryCode: decoded.countryCode || '+91',
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'TokenExpiredError') {
      throw unauthorized('Access token expired', 'TOKEN_EXPIRED');
    }
    throw unauthorized('Invalid or expired access token', 'INVALID_TOKEN');
  }
}

export function verifyRefreshJwt(token: string, config: AppConfig): RefreshJwtPayload {
  try {
    const decoded = jwt.verify(token, config.jwtRefreshSecret) as RefreshJwtPayload;
    if (decoded.type !== 'refresh' || !decoded.sub || !decoded.jti) {
      throw unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
    }
    return decoded;
  } catch {
    throw unauthorized('Invalid or expired refresh token', 'INVALID_REFRESH_TOKEN');
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const parts = header.split(' ');
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
    return null;
  }
  return parts[1].trim() || null;
}

export function createOptionalAuth(ctx: AppContext) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    if (!token) {
      next();
      return;
    }
    try {
      const decoded = verifyAccessToken(token, ctx.config);
      const dbUser = ctx.db
        .prepare('SELECT id, role, phone, country_code, is_active FROM users WHERE id = ?')
        .get(decoded.id) as
        | { id: string; role: UserRole; phone: string; country_code: string; is_active: number }
        | undefined;
      if (dbUser && dbUser.is_active === 1) {
        req.authUser = {
          id: dbUser.id,
          role: dbUser.role,
          phone: dbUser.phone,
          countryCode: dbUser.country_code,
        };
      }
      next();
    } catch {
      next();
    }
  };
}

export function createRequireAuth(ctx: AppContext) {
  return (...allowedRoles: UserRole[]) =>
    (req: Request, _res: Response, next: NextFunction): void => {
      const token = extractBearerToken(req);
      if (!token) {
        next(unauthorized('Missing Authorization Bearer token'));
        return;
      }

      let authUser: AuthenticatedUser;
      try {
        authUser = verifyAccessToken(token, ctx.config);
      } catch (err) {
        next(err);
        return;
      }

      const dbUser = ctx.db
        .prepare('SELECT id, role, phone, country_code, is_active FROM users WHERE id = ?')
        .get(authUser.id) as
        | { id: string; role: UserRole; phone: string; country_code: string; is_active: number }
        | undefined;

      if (!dbUser || dbUser.is_active !== 1) {
        next(unauthorized('User account is inactive or missing'));
        return;
      }

      const currentUser: AuthenticatedUser = {
        id: dbUser.id,
        role: dbUser.role,
        phone: dbUser.phone,
        countryCode: dbUser.country_code,
      };

      if (allowedRoles.length > 0 && !allowedRoles.includes(currentUser.role)) {
        next(forbidden(`Role '${currentUser.role}' is not permitted for this resource`));
        return;
      }

      req.authUser = currentUser;
      next();
    };
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createInMemoryRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.maxRequests) {
      next(tooManyRequests());
      return;
    }

    if (buckets.size > 5000) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }

    next();
  };
}
