import { Router } from 'express';
import {
  haversineKm,
  locationUpdateSchema,
  type BookingStatus,
  type TrackingEvent,
} from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso, roundMoney, withTransaction } from '../db';
import { asyncHandler, conflict, forbidden, notFound, parseSchema, sendSuccess } from '../errors';
import { createRequireAuth } from '../middleware/auth';

const ACTIVE_TRACKING_STATUSES = new Set<string>([
  'assigned',
  'arriving',
  'picked_up',
  'in_transit',
]);

export function createTrackingRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  router.post(
    '/captain/location/update',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const body = parseSchema(locationUpdateSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      let captainRow = ctx.db
        .prepare('SELECT id, user_id FROM captains WHERE user_id = ?')
        .get(user.id) as { id: string; user_id: string } | undefined;

      if (!captainRow && (user.role === 'admin' || user.role === 'super_admin') && body.bookingId) {
        const bookingCap = ctx.db
          .prepare('SELECT captain_id FROM bookings WHERE id = ?')
          .get(body.bookingId) as { captain_id: string | null } | undefined;
        if (bookingCap?.captain_id) {
          captainRow = ctx.db
            .prepare('SELECT id, user_id FROM captains WHERE id = ?')
            .get(bookingCap.captain_id) as { id: string; user_id: string } | undefined;
        }
      }

      if (!captainRow) {
        throw notFound('Captain profile not found');
      }

      let activeBooking: Record<string, unknown> | undefined;
      if (body.bookingId) {
        activeBooking = ctx.db
          .prepare('SELECT * FROM bookings WHERE id = ?')
          .get(body.bookingId) as Record<string, unknown> | undefined;
        if (!activeBooking) {
          throw notFound('Booking not found');
        }
        if (
          !activeBooking.captain_id ||
          String(activeBooking.captain_id) !== captainRow.id
        ) {
          throw forbidden('Captain is not assigned to this booking');
        }
        if (!ACTIVE_TRACKING_STATUSES.has(String(activeBooking.status))) {
          throw conflict(
            `Cannot record tracking ping for booking in '${String(activeBooking.status)}' status`,
            'BOOKING_NOT_ACTIVE'
          );
        }
      } else {
        activeBooking = ctx.db
          .prepare(
            `SELECT * FROM bookings
             WHERE captain_id = ? AND status IN ('assigned', 'arriving', 'picked_up', 'in_transit')
             ORDER BY updated_at DESC LIMIT 1`
          )
          .get(captainRow.id) as Record<string, unknown> | undefined;
      }

      withTransaction(ctx.db, () => {
        ctx.db
          .prepare(
            `UPDATE captains
             SET current_lat = ?, current_lng = ?, current_heading = COALESCE(?, current_heading),
                 last_location_at = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(body.lat, body.lng, body.heading ?? null, now, now, captainRow.id);

        ctx.db
          .prepare(
            `INSERT INTO location_history (
              booking_id, captain_id, lat, lng, heading, speed_kmh, accuracy_m, recorded_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            activeBooking ? String(activeBooking.id) : null,
            captainRow.id,
            body.lat,
            body.lng,
            body.heading ?? null,
            body.speedKmh ?? null,
            body.accuracyM ?? null,
            now
          );
      });

      if (activeBooking) {
        const status = String(activeBooking.status) as BookingStatus;
        const target =
          status === 'assigned' || status === 'arriving'
            ? {
                lat: Number(activeBooking.pickup_lat),
                lng: Number(activeBooking.pickup_lng),
              }
            : {
                lat: Number(activeBooking.drop_lat),
                lng: Number(activeBooking.drop_lng),
              };

        const distanceRemainingKm = roundMoney(
          haversineKm({ lat: body.lat, lng: body.lng }, target) * 1.25
        );
        const speedKmh = body.speedKmh && body.speedKmh > 5 ? body.speedKmh : 24;
        const etaMinutes = Math.max(1, Math.ceil((distanceRemainingKm / speedKmh) * 60));

        const event: TrackingEvent = {
          bookingId: String(activeBooking.id),
          captainId: captainRow.id,
          lat: body.lat,
          lng: body.lng,
          heading: body.heading ?? null,
          speedKmh: body.speedKmh ?? null,
          etaMinutes,
          distanceRemainingKm,
          status,
          timestamp: now,
        };

        void ctx.cache.setJson(`tracking:booking:${event.bookingId}`, event, 30);
        void ctx.cache.setJson(
          `captain:loc:${captainRow.id}`,
          {
            captainId: captainRow.id,
            lat: body.lat,
            lng: body.lng,
            heading: body.heading ?? null,
            speedKmh: body.speedKmh ?? null,
            updatedAt: now,
          },
          120
        );
        ctx.trackingHub.broadcast(event.bookingId, event);
        sendSuccess(res, event, 200, 'Location updated and broadcast');
        return;
      }

      void ctx.cache.setJson(
        `captain:loc:${captainRow.id}`,
        {
          captainId: captainRow.id,
          lat: body.lat,
          lng: body.lng,
          heading: body.heading ?? null,
          speedKmh: body.speedKmh ?? null,
          updatedAt: now,
        },
        120
      );

      sendSuccess(res, {
        captainId: captainRow.id,
        lat: body.lat,
        lng: body.lng,
        heading: body.heading ?? null,
        speedKmh: body.speedKmh ?? null,
        timestamp: now,
      });
    })
  );

  return router;
}
