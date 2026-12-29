import { Router } from 'express';
import { createParcelSchema, parcelOtpSchema, type BookingRecord } from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso, withTransaction } from '../db';
import {
  asyncHandler,
  badRequest,
  conflict,
  forbidden,
  notFound,
  parseSchema,
  sendSuccess,
  tooManyRequests,
} from '../errors';
import { createRequireAuth } from '../middleware/auth';
import {
  broadcastBookingSnapshot,
  createBookingRecord,
  transitionBookingStatus,
} from '../services/bookingService';
import { hydrateBooking } from '../services/mappers';

const MAX_PARCEL_OTP_ATTEMPTS = 5;

export function createParcelRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  router.post(
    '/parcel/create',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(createParcelSchema, req.body);
      const booking = createBookingRecord(ctx, req.authUser!.id, {
        serviceType: 'parcel',
        vehicleType: body.vehicleType,
        city: body.city,
        pickup: body.pickup,
        drop: body.drop,
        paymentMethod: body.paymentMethod,
        couponCode: body.couponCode,
        scheduledAt: body.scheduledAt,
        parcel: {
          senderName: body.senderName,
          senderPhone: body.senderPhone,
          recipientName: body.recipientName,
          recipientPhone: body.recipientPhone,
          packageCategory: body.packageCategory,
          packageDescription: body.packageDescription,
          weightKg: body.weightKg,
          declaredValue: body.declaredValue,
          isFragile: body.isFragile,
          requiresSignature: body.requiresSignature,
        },
      });

      sendSuccess(res, booking, 201, 'Parcel booking created');
    })
  );

  router.post(
    '/parcel/pickup-otp',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const body = parseSchema(parcelOtpSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      type Outcome =
        | { ok: true; booking: BookingRecord }
        | { ok: false; reason: 'locked' | 'invalid' };

      const outcome = withTransaction<Outcome>(ctx.db, () => {
        const bookingRow = ctx.db
          .prepare('SELECT * FROM bookings WHERE id = ? AND service_type = ?')
          .get(body.bookingId, 'parcel') as Record<string, unknown> | undefined;
        if (!bookingRow) {
          throw notFound('Parcel booking not found');
        }

        if (user.role === 'captain') {
          const cap = ctx.db
            .prepare('SELECT id FROM captains WHERE user_id = ?')
            .get(user.id) as { id: string } | undefined;
          if (!cap || String(bookingRow.captain_id) !== cap.id) {
            throw forbidden('Only the assigned captain can verify pickup OTP');
          }
        }

        const currentStatus = String(bookingRow.status);
        if (currentStatus !== 'assigned' && currentStatus !== 'arriving') {
          throw conflict(
            `Parcel pickup OTP cannot be verified while booking is '${currentStatus}'`,
            'INVALID_STATUS_TRANSITION'
          );
        }

        const parcelRow = ctx.db
          .prepare('SELECT * FROM parcel_details WHERE booking_id = ?')
          .get(body.bookingId) as Record<string, unknown> | undefined;
        if (!parcelRow) {
          throw notFound('Parcel details not found');
        }

        if (parcelRow.pickup_verified_at) {
          throw conflict('Parcel pickup OTP has already been verified', 'ALREADY_VERIFIED');
        }

        if (Number(parcelRow.pickup_otp_attempts ?? 0) >= MAX_PARCEL_OTP_ATTEMPTS) {
          return { ok: false, reason: 'locked' };
        }

        if (String(parcelRow.pickup_otp) !== body.otp) {
          ctx.db
            .prepare(
              'UPDATE parcel_details SET pickup_otp_attempts = pickup_otp_attempts + 1, updated_at = ? WHERE booking_id = ?'
            )
            .run(now, body.bookingId);
          return { ok: false, reason: 'invalid' };
        }

        ctx.db
          .prepare(
            `UPDATE parcel_details
             SET pickup_verified_at = ?, pickup_proof_url = COALESCE(?, pickup_proof_url), updated_at = ?
             WHERE booking_id = ?`
          )
          .run(now, body.proofPhotoUrl ?? null, now, body.bookingId);

        ctx.db
          .prepare(
            `UPDATE bookings
             SET status = 'picked_up', picked_up_at = COALESCE(picked_up_at, ?), updated_at = ?
             WHERE id = ?`
          )
          .run(now, now, body.bookingId);

        const freshRow = ctx.db
          .prepare('SELECT * FROM bookings WHERE id = ?')
          .get(body.bookingId) as Record<string, unknown>;
        return {
          ok: true,
          booking: hydrateBooking(ctx.db, freshRow, { viewerRole: user.role }),
        };
      });

      if (!outcome.ok) {
        if (outcome.reason === 'locked') {
          throw tooManyRequests('Maximum parcel pickup OTP attempts exceeded');
        }
        throw badRequest('Invalid parcel pickup OTP', 'INVALID_PICKUP_OTP');
      }

      broadcastBookingSnapshot(ctx, outcome.booking);
      sendSuccess(res, outcome.booking, 200, 'Parcel pickup OTP verified');
    })
  );

  router.post(
    '/parcel/delivery-otp',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const body = parseSchema(parcelOtpSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      type Outcome =
        | { ok: true; booking: BookingRecord }
        | { ok: false; reason: 'locked' | 'invalid' };

      const outcome = withTransaction<Outcome>(ctx.db, () => {
        const bookingRow = ctx.db
          .prepare('SELECT * FROM bookings WHERE id = ? AND service_type = ?')
          .get(body.bookingId, 'parcel') as Record<string, unknown> | undefined;
        if (!bookingRow) {
          throw notFound('Parcel booking not found');
        }

        if (user.role === 'captain') {
          const cap = ctx.db
            .prepare('SELECT id FROM captains WHERE user_id = ?')
            .get(user.id) as { id: string } | undefined;
          if (!cap || String(bookingRow.captain_id) !== cap.id) {
            throw forbidden('Only the assigned captain can verify delivery OTP');
          }
        }

        const currentStatus = String(bookingRow.status);
        if (currentStatus !== 'picked_up' && currentStatus !== 'in_transit') {
          throw conflict(
            `Parcel delivery OTP requires status 'picked_up' or 'in_transit' (current: '${currentStatus}')`,
            'INVALID_STATUS_TRANSITION'
          );
        }

        const parcelRow = ctx.db
          .prepare('SELECT * FROM parcel_details WHERE booking_id = ?')
          .get(body.bookingId) as Record<string, unknown> | undefined;
        if (!parcelRow) {
          throw notFound('Parcel details not found');
        }

        if (!parcelRow.pickup_verified_at) {
          throw conflict('Parcel pickup must be verified before delivery', 'PICKUP_NOT_VERIFIED');
        }

        if (parcelRow.delivery_verified_at) {
          throw conflict('Parcel delivery OTP has already been verified', 'ALREADY_VERIFIED');
        }

        if (Number(parcelRow.delivery_otp_attempts ?? 0) >= MAX_PARCEL_OTP_ATTEMPTS) {
          return { ok: false, reason: 'locked' };
        }

        if (String(parcelRow.delivery_otp) !== body.otp) {
          ctx.db
            .prepare(
              'UPDATE parcel_details SET delivery_otp_attempts = delivery_otp_attempts + 1, updated_at = ? WHERE booking_id = ?'
            )
            .run(now, body.bookingId);
          return { ok: false, reason: 'invalid' };
        }

        ctx.db
          .prepare(
            `UPDATE parcel_details
             SET delivery_verified_at = ?, delivery_proof_url = COALESCE(?, delivery_proof_url), updated_at = ?
             WHERE booking_id = ?`
          )
          .run(now, body.proofPhotoUrl ?? null, now, body.bookingId);

        const completed = transitionBookingStatus(ctx, {
          bookingId: body.bookingId,
          nextStatus: 'completed',
          actorRole: user.role,
          allowParcelDirect: true,
        });

        return { ok: true, booking: completed };
      });

      if (!outcome.ok) {
        if (outcome.reason === 'locked') {
          throw tooManyRequests('Maximum parcel delivery OTP attempts exceeded');
        }
        throw badRequest('Invalid parcel delivery OTP', 'INVALID_DELIVERY_OTP');
      }

      sendSuccess(res, outcome.booking, 200, 'Parcel delivery OTP verified and completed');
    })
  );

  return router;
}
