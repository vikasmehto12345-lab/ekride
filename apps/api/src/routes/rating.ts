import crypto from 'node:crypto';
import { Router } from 'express';
import { submitRatingSchema } from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso, roundMoney, withTransaction } from '../db';
import {
  asyncHandler,
  badRequest,
  conflict,
  forbidden,
  notFound,
  parseSchema,
  sendSuccess,
} from '../errors';
import { createRequireAuth } from '../middleware/auth';
import { mapRating } from '../services/mappers';

export function createRatingRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  router.post(
    '/rating/submit',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(submitRatingSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      const rating = withTransaction(ctx.db, () => {
        const booking = ctx.db
          .prepare('SELECT id, customer_id, captain_id, status FROM bookings WHERE id = ?')
          .get(body.bookingId) as
          | {
              id: string;
              customer_id: string;
              captain_id: string | null;
              status: string;
            }
          | undefined;

        if (!booking) {
          throw notFound('Booking not found');
        }
        if (booking.status !== 'completed') {
          throw badRequest('Ratings can only be submitted for completed bookings', 'BOOKING_NOT_COMPLETED');
        }
        if (!booking.captain_id) {
          throw badRequest('Booking has no assigned captain', 'NO_CAPTAIN_ASSIGNED');
        }

        const captain = ctx.db
          .prepare('SELECT id, user_id FROM captains WHERE id = ?')
          .get(booking.captain_id) as { id: string; user_id: string } | undefined;

        if (!captain) {
          throw notFound('Assigned captain not found');
        }

        let raterRole: 'customer' | 'captain';
        let rateeId: string;

        if (user.id === booking.customer_id) {
          raterRole = 'customer';
          rateeId = captain.user_id;
        } else if (user.id === captain.user_id) {
          raterRole = 'captain';
          rateeId = booking.customer_id;
        } else {
          throw forbidden('Only the booking customer or captain can submit a rating');
        }

        const existing = ctx.db
          .prepare('SELECT id FROM ratings WHERE booking_id = ? AND rater_id = ?')
          .get(booking.id, user.id);

        if (existing) {
          throw conflict('You have already rated this booking', 'ALREADY_RATED');
        }

        const ratingId = crypto.randomUUID();
        ctx.db
          .prepare(
            `INSERT INTO ratings (
              id, booking_id, rater_id, ratee_id, rater_role, score, tags, comment, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            ratingId,
            booking.id,
            user.id,
            rateeId,
            raterRole,
            body.score,
            JSON.stringify(body.tags),
            body.comment ?? null,
            now
          );

        if (raterRole === 'customer') {
          const avgRow = ctx.db
            .prepare(
              `SELECT AVG(score) as avg_score FROM ratings
               WHERE ratee_id = ? AND rater_role = 'customer'`
            )
            .get(captain.user_id) as { avg_score: number | null };
          if (avgRow.avg_score !== null) {
            ctx.db
              .prepare('UPDATE captains SET rating_avg = ?, updated_at = ? WHERE id = ?')
              .run(roundMoney(avgRow.avg_score), now, captain.id);
          }
        }

        const row = ctx.db.prepare('SELECT * FROM ratings WHERE id = ?').get(ratingId) as Record<
          string,
          unknown
        >;
        return mapRating(row);
      });

      sendSuccess(res, rating, 201, 'Rating submitted');
    })
  );

  return router;
}
