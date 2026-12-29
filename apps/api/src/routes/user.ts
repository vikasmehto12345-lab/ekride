import crypto from 'node:crypto';
import { Router } from 'express';
import { addressSchema, updateProfileSchema } from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso, withTransaction } from '../db';
import { asyncHandler, conflict, notFound, parseSchema, sendSuccess } from '../errors';
import { createRequireAuth } from '../middleware/auth';
import { mapUserAddress, mapUserProfile } from '../services/mappers';

export function createUserRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  router.get(
    '/user/profile',
    requireAuth(),
    asyncHandler((req, res) => {
      const row = ctx.db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(req.authUser!.id) as Record<string, unknown> | undefined;
      if (!row) {
        throw notFound('User profile not found');
      }
      sendSuccess(res, mapUserProfile(row));
    })
  );

  router.put(
    '/user/profile',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(updateProfileSchema, req.body);
      const userId = req.authUser!.id;
      const now = nowIso();

      if (body.email) {
        const dup = ctx.db
          .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?')
          .get(body.email, userId);
        if (dup) {
          throw conflict('Email is already registered to another user', 'EMAIL_TAKEN');
        }
      }

      const fields: string[] = ['updated_at = ?'];
      const values: Array<string | null> = [now];

      if (body.fullName !== undefined) {
        fields.push('full_name = ?');
        values.push(body.fullName);
      }
      if (body.email !== undefined) {
        fields.push('email = ?');
        values.push(body.email);
      }
      if (body.avatarUrl !== undefined) {
        fields.push('avatar_url = ?');
        values.push(body.avatarUrl);
      }
      if (body.fcmToken !== undefined) {
        fields.push('fcm_token = ?');
        values.push(body.fcmToken);
      }

      values.push(userId);
      ctx.db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values);

      const updated = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
        string,
        unknown
      >;
      sendSuccess(res, mapUserProfile(updated), 200, 'Profile updated');
    })
  );

  router.get(
    '/user/addresses',
    requireAuth(),
    asyncHandler((req, res) => {
      const rows = ctx.db
        .prepare(
          `SELECT * FROM user_addresses
           WHERE user_id = ?
           ORDER BY is_default DESC, created_at DESC`
        )
        .all(req.authUser!.id) as Record<string, unknown>[];
      sendSuccess(res, rows.map(mapUserAddress));
    })
  );

  router.post(
    '/user/addresses',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(addressSchema, req.body);
      const userId = req.authUser!.id;
      const now = nowIso();
      const id = crypto.randomUUID();

      const created = withTransaction(ctx.db, () => {
        if (body.isDefault) {
          ctx.db
            .prepare('UPDATE user_addresses SET is_default = 0, updated_at = ? WHERE user_id = ?')
            .run(now, userId);
        }

        ctx.db
          .prepare(
            `INSERT INTO user_addresses (
              id, user_id, label, custom_label, formatted_address, landmark,
              lat, lng, city, postal_code, is_default, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            userId,
            body.label,
            body.customLabel ?? null,
            body.formattedAddress,
            body.landmark ?? null,
            body.lat,
            body.lng,
            body.city ?? null,
            body.postalCode ?? null,
            body.isDefault ? 1 : 0,
            now,
            now
          );

        return ctx.db.prepare('SELECT * FROM user_addresses WHERE id = ?').get(id) as Record<
          string,
          unknown
        >;
      });

      sendSuccess(res, mapUserAddress(created), 201, 'Address saved');
    })
  );

  return router;
}
