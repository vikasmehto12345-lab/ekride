import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  refreshTokenSchema,
  sendOtpSchema,
  verifyOtpSchema,
  type AuthSessionResponse,
  type AuthTokens,
  type UserRole,
} from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso, withTransaction } from '../db';
import {
  asyncHandler,
  badRequest,
  forbidden,
  parseSchema,
  sendSuccess,
  tooManyRequests,
  unauthorized,
} from '../errors';
import {
  createInMemoryRateLimiter,
  createOptionalAuth,
  createRequireAuth,
  hashSecret,
  hmacOtp,
  safeTimingEqualHex,
  signAccessToken,
  signRefreshToken,
  verifyRefreshJwt,
} from '../middleware/auth';
import { ensureWallet } from '../services/bookingService';
import { mapAuthUser } from '../services/mappers';
import { syncDocumentToFirestore, verifyFirebaseIdToken } from '../firebase';

const logoutBodySchema = z
  .object({
    refreshToken: z.string().trim().min(10).optional(),
  })
  .optional();

const wsTicketBodySchema = z
  .object({
    bookingId: z.string().uuid().optional(),
  })
  .optional();

function generateReferralCode(phone: string): string {
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `EKR${phone.slice(-4)}${suffix}`;
}

export function createAuthRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);
  const optionalAuth = createOptionalAuth(ctx);
  const authRateLimiter = createInMemoryRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
  });

  router.use('/auth', authRateLimiter);

  router.post(
    '/auth/send-otp',
    asyncHandler(async (req, res) => {
      const body = parseSchema(sendOtpSchema, req.body);
      const now = nowIso();
      const nowMs = Date.now();
      const expiresAt = new Date(nowMs + ctx.config.otpExpirySeconds * 1000).toISOString();
      const windowStartIso = new Date(
        nowMs - ctx.config.otpSendWindowSeconds * 1000
      ).toISOString();

      const existingUser = ctx.db
        .prepare('SELECT id, is_active FROM users WHERE country_code = ? AND phone = ? LIMIT 1')
        .get(body.countryCode, body.phone) as { id: string; is_active: number } | undefined;

      if (existingUser && existingUser.is_active !== 1) {
        throw forbidden('User account is suspended or inactive', 'ACCOUNT_INACTIVE');
      }

      const activeLocked = ctx.db
        .prepare(
          `SELECT id, attempts, expires_at FROM otp_codes
           WHERE country_code = ? AND phone = ? AND consumed_at IS NULL
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(body.countryCode, body.phone) as
        | { id: string; attempts: number; expires_at: string }
        | undefined;

      if (
        activeLocked &&
        activeLocked.attempts >= ctx.config.otpMaxAttempts &&
        Date.parse(activeLocked.expires_at) > nowMs
      ) {
        throw tooManyRequests(
          'OTP verification temporarily locked due to too many failed attempts'
        );
      }

      const recentSends = ctx.db
        .prepare(
          `SELECT COUNT(*) as cnt FROM otp_codes
           WHERE country_code = ? AND phone = ? AND created_at >= ?`
        )
        .get(body.countryCode, body.phone, windowStartIso) as { cnt: number };

      if (recentSends.cnt >= ctx.config.otpSendMaxPerWindow) {
        throw tooManyRequests('Too many OTP requests for this phone number. Please wait.');
      }

      const otpCode =
        ctx.config.isLocalDev && ctx.config.otpDevBypassCode
          ? ctx.config.otpDevBypassCode
          : String(crypto.randomInt(100000, 1000000));

      const codeHash = hmacOtp(
        body.countryCode,
        body.phone,
        otpCode,
        ctx.config.otpHmacSecret
      );
      const id = crypto.randomUUID();

      ctx.db
        .prepare(
          `INSERT INTO otp_codes (
            id, country_code, phone, role, code_hash, attempts, expires_at, consumed_at, created_at
          ) VALUES (?, ?, ?, ?, ?, 0, ?, NULL, ?)`
        )
        .run(id, body.countryCode, body.phone, body.role ?? null, codeHash, expiresAt, now);

      const channel = body.channel ?? 'sms';
      let whatsappDispatched = false;
      const waToken = process.env.WHATSAPP_CLOUD_TOKEN?.trim();
      const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
      const fullDigits = `${body.countryCode.replace(/\D/g, '')}${body.phone.replace(/\D/g, '')}`;

      if (channel === 'whatsapp' && waToken && waPhoneId) {
        try {
          const waRes = await fetch(`https://graph.facebook.com/v20.0/${waPhoneId}/messages`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${waToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: fullDigits,
              type: 'text',
              text: {
                body: `Ekride Login OTP: ${otpCode}. Valid for ${Math.round(ctx.config.otpExpirySeconds / 60)} minutes. Do not share with anyone.`,
              },
            }),
          });
          whatsappDispatched = waRes.ok;
        } catch {
          whatsappDispatched = false;
        }
      }

      const responseData: {
        sent: boolean;
        channel: 'sms' | 'whatsapp';
        expiresInSeconds: number;
        whatsappDispatched?: boolean;
        devOtp?: string;
      } = {
        sent: true,
        channel,
        expiresInSeconds: ctx.config.otpExpirySeconds,
      };

      if (channel === 'whatsapp') {
        if (!whatsappDispatched && !ctx.config.isLocalDev) {
          throw badRequest(
            'WhatsApp OTP service is not configured on the server yet. Please use Continue with Google or configure WhatsApp Cloud API.',
            'WHATSAPP_NOT_CONFIGURED'
          );
        }
        responseData.whatsappDispatched = whatsappDispatched;
      }

      if (ctx.config.isLocalDev) {
        responseData.devOtp = otpCode;
      }

      sendSuccess(
        res,
        responseData,
        200,
        channel === 'whatsapp' ? 'WhatsApp OTP sent' : 'OTP dispatched successfully'
      );
    })
  );

  router.post(
    '/auth/verify-otp',
    asyncHandler((req, res) => {
      const body = parseSchema(verifyOtpSchema, req.body);
      const now = nowIso();
      const nowMs = Date.now();

      type VerifyOutcome =
        | { ok: true; session: AuthSessionResponse }
        | { ok: false; reason: 'not_found' | 'locked' | 'expired' | 'invalid' };

      const outcome = withTransaction<VerifyOutcome>(ctx.db, () => {
        const otpRow = ctx.db
          .prepare(
            `SELECT * FROM otp_codes
             WHERE country_code = ? AND phone = ? AND consumed_at IS NULL
             ORDER BY created_at DESC LIMIT 1`
          )
          .get(body.countryCode, body.phone) as
          | {
              id: string;
              code_hash: string;
              attempts: number;
              expires_at: string;
            }
          | undefined;

        if (!otpRow) {
          return { ok: false, reason: 'not_found' };
        }

        if (otpRow.attempts >= ctx.config.otpMaxAttempts) {
          return { ok: false, reason: 'locked' };
        }

        if (Date.parse(otpRow.expires_at) <= nowMs) {
          return { ok: false, reason: 'expired' };
        }

        const incomingHash = hmacOtp(
          body.countryCode,
          body.phone,
          body.otp,
          ctx.config.otpHmacSecret
        );
        const isBypassMatch =
          ctx.config.isLocalDev &&
          ctx.config.otpDevBypassCode !== null &&
          safeTimingEqualHex(body.otp, ctx.config.otpDevBypassCode);

        if (!isBypassMatch && !safeTimingEqualHex(incomingHash, otpRow.code_hash)) {
          ctx.db
            .prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?')
            .run(otpRow.id);
          return { ok: false, reason: 'invalid' };
        }

        ctx.db
          .prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?')
          .run(now, otpRow.id);

        const existingUser = ctx.db
          .prepare(
            'SELECT * FROM users WHERE country_code = ? AND phone = ? LIMIT 1'
          )
          .get(body.countryCode, body.phone) as Record<string, unknown> | undefined;

        let isNewUser = false;
        let userRow: Record<string, unknown>;

        if (existingUser) {
          const storedRole = existingUser.role as UserRole;
          if (body.role) {
            const adminPermitted =
              body.role === 'admin' && storedRole === 'super_admin';
            if (body.role !== storedRole && !adminPermitted) {
              throw forbidden(
                `Account role '${storedRole}' cannot sign in as '${body.role}'`,
                'ROLE_MISMATCH'
              );
            }
          }
          if (Number(existingUser.is_active) !== 1) {
            throw forbidden('User account is suspended or inactive', 'ACCOUNT_INACTIVE');
          }

          ctx.db
            .prepare(
              `UPDATE users
               SET is_verified = 1,
                   full_name = COALESCE(?, full_name),
                   fcm_token = COALESCE(?, fcm_token),
                   last_login_at = ?, updated_at = ?
               WHERE id = ?`
            )
            .run(body.fullName ?? null, body.fcmToken ?? null, now, now, String(existingUser.id));

          userRow = ctx.db
            .prepare('SELECT * FROM users WHERE id = ?')
            .get(String(existingUser.id)) as Record<string, unknown>;
        } else {
          const requestedRole = body.role ?? 'customer';
          if (requestedRole === 'admin' || requestedRole === 'super_admin') {
            throw forbidden(
              'Admin accounts cannot be self-provisioned via OTP signup',
              'ADMIN_SIGNUP_FORBIDDEN'
            );
          }

          isNewUser = true;
          const userId = crypto.randomUUID();
          ctx.db
            .prepare(
              `INSERT INTO users (
                id, country_code, phone, full_name, role, fcm_token,
                is_active, is_verified, referral_code, last_login_at, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?)`
            )
            .run(
              userId,
              body.countryCode,
              body.phone,
              body.fullName ?? null,
              requestedRole,
              body.fcmToken ?? null,
              generateReferralCode(body.phone),
              now,
              now,
              now
            );

          ensureWallet(ctx.db, userId);

          if (requestedRole === 'captain') {
            ctx.db
              .prepare(
                `INSERT INTO captains (
                  id, user_id, vehicle_type, service_types, city,
                  kyc_status, is_online, is_available, rating_avg, total_trips,
                  created_at, updated_at
                ) VALUES (?, ?, 'bike_standard', '["bike"]', 'Bengaluru', 'pending', 0, 1, 5.0, 0, ?, ?)`
              )
              .run(crypto.randomUUID(), userId, now, now);
          }

          userRow = ctx.db
            .prepare('SELECT * FROM users WHERE id = ?')
            .get(userId) as Record<string, unknown>;
        }

        const user = mapAuthUser(userRow);
        const tokenId = crypto.randomUUID();
        const familyId = crypto.randomUUID();
        const accessToken = signAccessToken(
          {
            id: user.id,
            role: user.role,
            phone: user.phone,
            countryCode: user.countryCode,
          },
          ctx.config
        );
        const refreshToken = signRefreshToken(user.id, tokenId, ctx.config);
        const refreshExpiresAt = new Date(
          Date.now() + ctx.config.jwtRefreshTtlSeconds * 1000
        ).toISOString();

        ctx.db
          .prepare(
            `INSERT INTO refresh_tokens (
              id, user_id, family_id, token_hash, device_id, expires_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            tokenId,
            user.id,
            familyId,
            hashSecret(refreshToken),
            body.deviceId ?? null,
            refreshExpiresAt,
            now
          );

        const tokens: AuthTokens = {
          accessToken,
          refreshToken,
          expiresInSeconds: ctx.config.jwtAccessTtlSeconds,
        };

        return { ok: true, session: { user, tokens, isNewUser } };
      });

      if (!outcome.ok) {
        switch (outcome.reason) {
          case 'not_found':
            throw badRequest('No active OTP found. Please request a new OTP.', 'OTP_NOT_FOUND');
          case 'locked':
            throw tooManyRequests('Maximum OTP verification attempts exceeded');
          case 'expired':
            throw badRequest('OTP has expired. Please request a new OTP.', 'OTP_EXPIRED');
          case 'invalid':
            throw badRequest('Invalid OTP code', 'INVALID_OTP');
        }
      }

      sendSuccess(res, outcome.session, 200, 'OTP verified');
    })
  );

  router.post(
    '/auth/refresh',
    asyncHandler((req, res) => {
      const body = parseSchema(refreshTokenSchema, req.body);
      const decoded = verifyRefreshJwt(body.refreshToken, ctx.config);
      const tokenHash = hashSecret(body.refreshToken);
      const now = nowIso();

      type RefreshOutcome =
        | { ok: true; user: ReturnType<typeof mapAuthUser>; tokens: AuthTokens }
        | { ok: false; code: 'INVALID_REFRESH_TOKEN' | 'TOKEN_REUSE_DETECTED' | 'REFRESH_TOKEN_EXPIRED' | 'USER_INACTIVE' };

      const outcome = withTransaction<RefreshOutcome>(ctx.db, () => {
        const stored = ctx.db
          .prepare('SELECT * FROM refresh_tokens WHERE token_hash = ? LIMIT 1')
          .get(tokenHash) as
          | {
              id: string;
              user_id: string;
              family_id: string;
              device_id: string | null;
              expires_at: string;
              revoked_at: string | null;
            }
          | undefined;

        if (!stored || stored.user_id !== decoded.sub) {
          return { ok: false, code: 'INVALID_REFRESH_TOKEN' };
        }

        if (stored.revoked_at) {
          ctx.db
            .prepare(
              'UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL'
            )
            .run(now, stored.family_id);
          return { ok: false, code: 'TOKEN_REUSE_DETECTED' };
        }

        if (Date.parse(stored.expires_at) <= Date.now()) {
          return { ok: false, code: 'REFRESH_TOKEN_EXPIRED' };
        }

        const userRow = ctx.db
          .prepare('SELECT * FROM users WHERE id = ? AND is_active = 1')
          .get(stored.user_id) as Record<string, unknown> | undefined;

        if (!userRow) {
          return { ok: false, code: 'USER_INACTIVE' };
        }

        const user = mapAuthUser(userRow);
        const newTokenId = crypto.randomUUID();
        const newAccessToken = signAccessToken(
          {
            id: user.id,
            role: user.role,
            phone: user.phone,
            countryCode: user.countryCode,
          },
          ctx.config
        );
        const newRefreshToken = signRefreshToken(user.id, newTokenId, ctx.config);
        const refreshExpiresAt = new Date(
          Date.now() + ctx.config.jwtRefreshTtlSeconds * 1000
        ).toISOString();

        ctx.db
          .prepare(
            'UPDATE refresh_tokens SET revoked_at = ?, replaced_by_id = ? WHERE id = ?'
          )
          .run(now, newTokenId, stored.id);

        ctx.db
          .prepare(
            `INSERT INTO refresh_tokens (
              id, user_id, family_id, token_hash, device_id, expires_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            newTokenId,
            user.id,
            stored.family_id,
            hashSecret(newRefreshToken),
            stored.device_id,
            refreshExpiresAt,
            now
          );

        return {
          ok: true,
          user,
          tokens: {
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
            expiresInSeconds: ctx.config.jwtAccessTtlSeconds,
          },
        };
      });

      if (!outcome.ok) {
        switch (outcome.code) {
          case 'INVALID_REFRESH_TOKEN':
            throw unauthorized('Refresh token not recognized', 'INVALID_REFRESH_TOKEN');
          case 'TOKEN_REUSE_DETECTED':
            throw unauthorized(
              'Refresh token was already rotated or revoked',
              'TOKEN_REUSE_DETECTED'
            );
          case 'REFRESH_TOKEN_EXPIRED':
            throw unauthorized('Refresh token expired', 'REFRESH_TOKEN_EXPIRED');
          case 'USER_INACTIVE':
            throw unauthorized('User not found or inactive');
        }
      }

      sendSuccess(res, { user: outcome.user, tokens: outcome.tokens }, 200, 'Token refreshed');
    })
  );

  router.post(
    '/auth/logout',
    optionalAuth,
    asyncHandler((req, res) => {
      const body = parseSchema(logoutBodySchema, req.body);
      const now = nowIso();

      if (body?.refreshToken) {
        const tokenHash = hashSecret(body.refreshToken);
        withTransaction(ctx.db, () => {
          const row = ctx.db
            .prepare('SELECT family_id FROM refresh_tokens WHERE token_hash = ? LIMIT 1')
            .get(tokenHash) as { family_id: string } | undefined;
          if (row) {
            ctx.db
              .prepare(
                'UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL'
              )
              .run(now, row.family_id);
          }
        });
      } else if (req.authUser) {
        ctx.db
          .prepare(
            'UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL'
          )
          .run(now, req.authUser.id);
      } else {
        throw unauthorized('Provide a refreshToken or Bearer token to logout');
      }

      sendSuccess(res, { loggedOut: true }, 200, 'Logged out successfully');
    })
  );

  router.post(
    '/auth/ws-ticket',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(wsTicketBodySchema, req.body);
      const user = req.authUser!;
      const nowMs = Date.now();

      for (const [k, v] of ctx.wsTickets.entries()) {
        if (v.expiresAt <= nowMs) {
          ctx.wsTickets.delete(k);
        }
      }

      const ticket = crypto.randomBytes(24).toString('hex');
      ctx.wsTickets.set(ticket, {
        userId: user.id,
        role: user.role,
        bookingId: body?.bookingId,
        expiresAt: nowMs + 30_000,
      });

      sendSuccess(res, {
        ticket,
        expiresInSeconds: 30,
      });
    })
  );

  router.post(
    '/auth/firebase-login',
    asyncHandler(async (req, res) => {
      const firebaseBodySchema = z.object({
        idToken: z.string().trim().min(20),
        role: z.enum(['customer', 'captain', 'admin']).optional(),
        fullName: z.string().trim().min(1).max(120).optional(),
      });
      const body = parseSchema(firebaseBodySchema, req.body);
      const decoded = await verifyFirebaseIdToken(body.idToken).catch(() => {
        throw unauthorized('Invalid or expired Firebase ID token', 'INVALID_FIREBASE_TOKEN');
      });

      const email = decoded.email ? decoded.email.trim().toLowerCase() : null;
      const emailVerified = decoded.email_verified === true;
      const rawPhone =
        typeof decoded.phone_number === 'string' ? decoded.phone_number.trim() : null;

      let parsedCountryCode = '+91';
      let parsedPhone: string | null = null;
      if (rawPhone) {
        const digitsOnly = rawPhone.replace(/[^0-9+]/g, '');
        if (digitsOnly.startsWith('+91') && digitsOnly.length >= 13) {
          parsedCountryCode = '+91';
          parsedPhone = digitsOnly.slice(3);
        } else {
          const m = digitsOnly.match(/^(\+\d{1,3})(\d{7,15})$/);
          if (m) {
            parsedCountryCode = m[1];
            parsedPhone = m[2];
          }
        }
      }

      const hasVerifiedEmail = Boolean(email && emailVerified);
      const hasVerifiedPhone = Boolean(parsedPhone);
      if (!hasVerifiedEmail && !hasVerifiedPhone) {
        throw forbidden(
          'A verified Google email or verified Firebase phone number is required',
          'IDENTITY_NOT_VERIFIED'
        );
      }

      const now = nowIso();
      const allowedAdminEmails = new Set(
        (process.env.ADMIN_EMAILS || 'vikasmehto12345@gmail.com')
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      );

      const session = withTransaction(ctx.db, () => {
        let userRow = (hasVerifiedEmail
          ? ctx.db.prepare('SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1').get(email!)
          : ctx.db
              .prepare('SELECT * FROM users WHERE country_code = ? AND phone = ? LIMIT 1')
              .get(parsedCountryCode, parsedPhone!)) as Record<string, unknown> | undefined;

        const isExistingAdmin =
          userRow !== undefined &&
          (String(userRow.role) === 'admin' || String(userRow.role) === 'super_admin');
        const isBootstrapAdmin =
          hasVerifiedEmail && (allowedAdminEmails.has(email!) || isExistingAdmin);

        if (body.role === 'admin' && !isBootstrapAdmin) {
          throw forbidden(
            'Admin sign-in requires an authorized admin Google account',
            'ADMIN_FORBIDDEN'
          );
        }

        const requestedRole: UserRole =
          body.role === 'captain'
            ? 'captain'
            : body.role === 'customer'
              ? 'customer'
              : isBootstrapAdmin
                ? 'super_admin'
                : 'customer';

        let isNewUser = false;
        if (!userRow) {
          isNewUser = true;
          const userId = crypto.randomUUID();
          const finalPhone =
            parsedPhone ?? `99${String(crypto.randomInt(10000000, 99999999))}`;
          const finalCountry = parsedPhone ? parsedCountryCode : '+91';
          ctx.db
            .prepare(
              `INSERT INTO users (
                id, country_code, phone, email, full_name, role, avatar_url,
                is_active, is_verified, referral_code, last_login_at, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?)`
            )
            .run(
              userId,
              finalCountry,
              finalPhone,
              hasVerifiedEmail ? email : null,
              body.fullName ??
                decoded.name ??
                (email ? email.split('@')[0] : 'Ekride User'),
              requestedRole,
              decoded.picture ?? null,
              generateReferralCode(finalPhone),
              now,
              now,
              now
            );
          ensureWallet(ctx.db, userId);
          userRow = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
            string,
            unknown
          >;
        } else {
          if (Number(userRow.is_active) !== 1) {
            throw forbidden('User account is suspended or inactive', 'ACCOUNT_INACTIVE');
          }
          const existingRole = String(userRow.role) as UserRole;
          const adminRoleCompatible =
            body.role === 'admin' &&
            (existingRole === 'admin' || existingRole === 'super_admin');
          if (body.role && existingRole !== requestedRole && !adminRoleCompatible) {
            throw forbidden(
              `Account is registered with role '${existingRole}', cannot sign in as '${requestedRole}'`,
              'ROLE_MISMATCH'
            );
          }
          ctx.db
            .prepare(
              `UPDATE users
               SET is_verified = 1,
                   full_name = COALESCE(?, full_name),
                   avatar_url = COALESCE(?, avatar_url),
                   last_login_at = ?, updated_at = ?
               WHERE id = ?`
            )
            .run(decoded.name ?? null, decoded.picture ?? null, now, now, String(userRow.id));
          userRow = ctx.db
            .prepare('SELECT * FROM users WHERE id = ?')
            .get(String(userRow.id)) as Record<string, unknown>;
        }

        if (String(userRow.role) === 'captain') {
          const existingCaptain = ctx.db
            .prepare('SELECT id FROM captains WHERE user_id = ? LIMIT 1')
            .get(String(userRow.id)) as { id: string } | undefined;
          if (!existingCaptain) {
            ctx.db
              .prepare(
                `INSERT INTO captains (
                  id, user_id, vehicle_type, service_types, city,
                  kyc_status, is_online, is_available, rating_avg, total_trips,
                  created_at, updated_at
                ) VALUES (?, ?, 'bike_standard', '["bike"]', 'Bengaluru', 'pending', 0, 1, 5.0, 0, ?, ?)`
              )
              .run(crypto.randomUUID(), String(userRow.id), now, now);
          }
        }

        const authUser = mapAuthUser(userRow);
        const accessToken = signAccessToken(authUser, ctx.config);
        const refreshTokenId = crypto.randomUUID();
        const familyId = crypto.randomUUID();
        const refreshToken = signRefreshToken(authUser.id, refreshTokenId, ctx.config);
        const refreshExpiresAt = new Date(
          Date.now() + ctx.config.jwtRefreshTtlSeconds * 1000
        ).toISOString();

        ctx.db
          .prepare(
            `INSERT INTO refresh_tokens (id, family_id, user_id, token_hash, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(refreshTokenId, familyId, authUser.id, hashSecret(refreshToken), refreshExpiresAt, now);

        return {
          user: authUser,
          tokens: {
            accessToken,
            refreshToken,
            expiresInSeconds: ctx.config.jwtAccessTtlSeconds,
          } satisfies AuthTokens,
          isNewUser,
        };
      });

      void syncDocumentToFirestore('users', decoded.uid, {
        uid: decoded.uid,
        email: email ?? '',
        fullName: session.user.fullName ?? 'Ekride User',
        role: session.user.role === 'super_admin' ? 'customer' : session.user.role,
        phone: session.user.phone,
        createdAt: now,
      });

      sendSuccess(res, session, 200, 'Firebase Google Sign-In successful');
    })
  );

  return router;
}
