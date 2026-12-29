import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  captainResponseSchema,
  findCaptainSchema,
  haversineKm,
  type DispatchOfferEvent,
  type MatchedCaptainCandidate,
  type ServiceType,
  type VehicleType,
} from '@ekride/shared';
import type { AppContext, DispatchOfferRecord } from '../context';
import { nowIso, parseJsonArray, roundMoney, withTransaction } from '../db';
import {
  asyncHandler,
  conflict,
  forbidden,
  notFound,
  parseSchema,
  sendSuccess,
} from '../errors';
import { createRequireAuth } from '../middleware/auth';
import { broadcastBookingSnapshot } from '../services/bookingService';
import { hydrateBooking } from '../services/mappers';

const findCaptainBodySchema = findCaptainSchema.extend({
  autoAssign: z.boolean().optional().default(false),
});

function pruneExpiredOffers(offers: Map<string, DispatchOfferRecord>): void {
  const nowMs = Date.now();
  for (const [k, v] of offers.entries()) {
    if (Date.parse(v.expiresAt) <= nowMs) {
      offers.delete(k);
    }
  }
}

export function createMatchingRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  router.post(
    '/matching/find-captain',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(findCaptainBodySchema, req.body);
      const user = req.authUser!;
      pruneExpiredOffers(ctx.dispatchOffers);

      const bookingRow = ctx.db
        .prepare('SELECT * FROM bookings WHERE id = ?')
        .get(body.bookingId) as Record<string, unknown> | undefined;

      if (!bookingRow) {
        throw notFound('Booking not found');
      }

      const isAdmin = user.role === 'admin' || user.role === 'super_admin';
      if (!isAdmin && String(bookingRow.customer_id) !== user.id) {
        throw forbidden('Only the booking customer or admin can trigger captain matching');
      }

      if (String(bookingRow.status) !== 'searching') {
        throw conflict(
          `Booking is already in '${String(bookingRow.status)}' state`,
          'BOOKING_NOT_SEARCHING'
        );
      }

      const existingOffer = ctx.dispatchOffers.get(body.bookingId);
      const rejectedSet = existingOffer?.rejectedCaptainIds ?? new Set<string>();

      const captainRows = ctx.db
        .prepare(
          `SELECT c.*, u.full_name
           FROM captains c
           JOIN users u ON u.id = c.user_id
           WHERE c.kyc_status = 'approved'
             AND c.is_online = 1
             AND c.is_available = 1
             AND LOWER(c.city) = LOWER(?)
             AND c.current_lat IS NOT NULL
             AND c.current_lng IS NOT NULL
             AND u.is_active = 1`
        )
        .all(String(bookingRow.city)) as Record<string, unknown>[];

      const pickup = {
        lat: Number(bookingRow.pickup_lat),
        lng: Number(bookingRow.pickup_lng),
      };
      const drop = {
        lat: Number(bookingRow.drop_lat),
        lng: Number(bookingRow.drop_lng),
      };
      const targetService = String(bookingRow.service_type) as ServiceType;
      const targetVehicle = String(bookingRow.vehicle_type) as VehicleType;

      const ranked: Array<{ candidate: MatchedCaptainCandidate; exactVehicle: boolean }> = [];

      for (const cap of captainRows) {
        const captainId = String(cap.id);
        if (rejectedSet.has(captainId)) continue;

        const capVehicle = String(cap.vehicle_type) as VehicleType;
        const capServices = parseJsonArray<ServiceType>(cap.service_types);
        const exactVehicle = capVehicle === targetVehicle;
        const supportsService = capServices.includes(targetService);

        if (!exactVehicle && !supportsService) continue;

        const distanceKm = haversineKm(
          { lat: Number(cap.current_lat), lng: Number(cap.current_lng) },
          pickup
        );
        if (distanceKm > body.radiusKm) continue;

        const roundedDist = roundMoney(distanceKm);
        const etaMinutes = Math.max(1, Math.ceil((roundedDist / 24) * 60));

        ranked.push({
          exactVehicle,
          candidate: {
            captainId,
            userId: String(cap.user_id),
            fullName: cap.full_name ? String(cap.full_name) : null,
            vehicleType: capVehicle,
            vehicleNumber: cap.vehicle_number ? String(cap.vehicle_number) : null,
            ratingAvg: Number(cap.rating_avg),
            distanceFromPickupKm: roundedDist,
            etaMinutes,
          },
        });
      }

      ranked.sort((a, b) => {
        if (a.candidate.distanceFromPickupKm !== b.candidate.distanceFromPickupKm) {
          return a.candidate.distanceFromPickupKm - b.candidate.distanceFromPickupKm;
        }
        if (a.exactVehicle !== b.exactVehicle) {
          return a.exactVehicle ? -1 : 1;
        }
        return b.candidate.ratingAvg - a.candidate.ratingAvg;
      });

      const candidates = ranked.slice(0, body.maxCandidates).map((r) => r.candidate);
      const now = nowIso();
      const expiresAt = new Date(Date.now() + 60_000).toISOString();

      ctx.dispatchOffers.set(body.bookingId, {
        bookingId: body.bookingId,
        candidateCaptainIds: candidates.map((c) => c.captainId),
        rejectedCaptainIds: rejectedSet,
        expiresAt,
        createdAt: now,
      });

      const offer: DispatchOfferEvent = {
        bookingId: String(bookingRow.id),
        bookingCode: String(bookingRow.booking_code),
        serviceType: targetService,
        vehicleType: targetVehicle,
        pickup: {
          ...pickup,
          address: String(bookingRow.pickup_address),
          city: String(bookingRow.city),
        },
        drop: {
          ...drop,
          address: String(bookingRow.drop_address),
          city: String(bookingRow.city),
        },
        estimatedDistanceKm: Number(bookingRow.estimated_distance_km),
        estimatedFare: Number(bookingRow.estimated_fare),
        currency: String(bookingRow.currency),
        expiresAt,
      };

      for (const candidate of candidates) {
        ctx.db
          .prepare(
            `INSERT INTO notifications (
              id, user_id, booking_id, channel, type, title, body, data, is_read, sent_at, created_at
            ) VALUES (?, ?, ?, 'push', 'dispatch_offer', ?, ?, ?, 0, ?, ?)`
          )
          .run(
            crypto.randomUUID(),
            candidate.userId,
            body.bookingId,
            `New ${targetService.toUpperCase()} Request`,
            `Pickup ${candidate.distanceFromPickupKm} km away · Est. ₹${offer.estimatedFare}`,
            JSON.stringify(offer),
            now,
            now
          );
      }

      let assignedBooking = null;
      let assignedCaptain: MatchedCaptainCandidate | null = null;

      if (body.autoAssign && candidates.length > 0) {
        const chosen = candidates[0];
        assignedBooking = withTransaction(ctx.db, () => {
          const result = ctx.db
            .prepare(
              `UPDATE bookings
               SET captain_id = ?, status = 'assigned', assigned_at = ?, updated_at = ?
               WHERE id = ? AND status = 'searching'`
            )
            .run(chosen.captainId, now, now, body.bookingId);

          if (Number(result.changes) === 0) {
            throw conflict('Booking was already assigned concurrently', 'ASSIGN_RACE');
          }

          ctx.db
            .prepare('UPDATE captains SET is_available = 0, updated_at = ? WHERE id = ?')
            .run(now, chosen.captainId);

          const updated = ctx.db
            .prepare('SELECT * FROM bookings WHERE id = ?')
            .get(body.bookingId) as Record<string, unknown>;
          return hydrateBooking(ctx.db, updated, { viewerRole: user.role });
        });
        assignedCaptain = chosen;
        broadcastBookingSnapshot(ctx, assignedBooking);
      }

      sendSuccess(res, {
        bookingId: body.bookingId,
        matchedCount: candidates.length,
        autoAssigned: Boolean(assignedCaptain),
        assignedCaptain,
        booking: assignedBooking,
        candidates,
        offer,
      });
    })
  );

  router.post(
    '/captain/accept',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const body = parseSchema(captainResponseSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();
      pruneExpiredOffers(ctx.dispatchOffers);

      const captain = ctx.db
        .prepare('SELECT * FROM captains WHERE user_id = ?')
        .get(user.id) as Record<string, unknown> | undefined;

      if (!captain) {
        throw notFound('Captain profile not found for this user');
      }
      if (String(captain.kyc_status) !== 'approved') {
        throw forbidden('Captain KYC must be approved before accepting bookings', 'KYC_NOT_APPROVED');
      }
      const cashInHand = Number(captain.cash_in_hand ?? 0);
      if (cashInHand >= 1000) {
        throw forbidden(
          `Cash limit ₹1,000 reached (₹${cashInHand.toFixed(0)} in hand). Deposit cash with Ekride Admin to unlock your ID.`,
          'CASH_LIMIT_EXCEEDED'
        );
      }
      if (Number(captain.is_online) !== 1) {
        throw forbidden('Captain must be online before accepting bookings', 'CAPTAIN_OFFLINE');
      }
      if (Number(captain.is_available) !== 1) {
        throw conflict('Captain already has an active assignment', 'CAPTAIN_BUSY');
      }

      const captainId = String(captain.id);

      const assigned = withTransaction(ctx.db, () => {
        const bookingRow = ctx.db
          .prepare('SELECT * FROM bookings WHERE id = ?')
          .get(body.bookingId) as Record<string, unknown> | undefined;
        if (!bookingRow) {
          throw notFound('Booking not found');
        }
        if (String(bookingRow.status) !== 'searching') {
          throw conflict('Booking is no longer available for acceptance', 'BOOKING_UNAVAILABLE');
        }

        if (String(captain.city).toLowerCase() !== String(bookingRow.city).toLowerCase()) {
          throw forbidden(
            `Captain city '${String(captain.city)}' does not match booking city '${String(bookingRow.city)}'`,
            'CITY_MISMATCH'
          );
        }

        const capServices = parseJsonArray<ServiceType>(captain.service_types);
        const compatible =
          String(captain.vehicle_type) === String(bookingRow.vehicle_type) ||
          capServices.includes(String(bookingRow.service_type) as ServiceType);

        if (!compatible) {
          throw forbidden(
            'Captain vehicle/service tier is not compatible with this booking',
            'VEHICLE_INCOMPATIBLE'
          );
        }

        const offer = ctx.dispatchOffers.get(body.bookingId);
        if (offer) {
          if (offer.rejectedCaptainIds.has(captainId)) {
            throw forbidden('Captain has already rejected this booking offer', 'OFFER_REJECTED');
          }
          if (
            offer.candidateCaptainIds.length > 0 &&
            !offer.candidateCaptainIds.includes(captainId)
          ) {
            throw forbidden(
              'Booking was dispatched to other candidate captains',
              'OFFER_NOT_ASSIGNED_TO_CAPTAIN'
            );
          }
        }

        const resUpdate = ctx.db
          .prepare(
            `UPDATE bookings
             SET captain_id = ?, status = 'assigned', assigned_at = ?, updated_at = ?
             WHERE id = ? AND status = 'searching'`
          )
          .run(captainId, now, now, body.bookingId);

        if (Number(resUpdate.changes) === 0) {
          throw conflict('Booking was claimed by another captain', 'BOOKING_CLAIMED');
        }

        ctx.db
          .prepare(
            `UPDATE captains
             SET is_available = 0,
                 current_lat = COALESCE(?, current_lat),
                 current_lng = COALESCE(?, current_lng),
                 last_location_at = COALESCE(?, last_location_at),
                 updated_at = ?
             WHERE id = ?`
          )
          .run(
            body.currentLat ?? null,
            body.currentLng ?? null,
            body.currentLat !== undefined ? now : null,
            now,
            captainId
          );

        const updatedRow = ctx.db
          .prepare('SELECT * FROM bookings WHERE id = ?')
          .get(body.bookingId) as Record<string, unknown>;
        return hydrateBooking(ctx.db, updatedRow, { viewerRole: user.role });
      });

      broadcastBookingSnapshot(ctx, assigned);
      sendSuccess(res, assigned, 200, 'Booking accepted');
    })
  );

  router.post(
    '/captain/reject',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const body = parseSchema(captainResponseSchema, req.body);
      const user = req.authUser!;
      pruneExpiredOffers(ctx.dispatchOffers);

      const captain = ctx.db
        .prepare('SELECT id FROM captains WHERE user_id = ?')
        .get(user.id) as { id: string } | undefined;
      if (!captain) {
        throw notFound('Captain profile not found');
      }

      const booking = ctx.db
        .prepare('SELECT id FROM bookings WHERE id = ?')
        .get(body.bookingId);
      if (!booking) {
        throw notFound('Booking not found');
      }

      let offer = ctx.dispatchOffers.get(body.bookingId);
      if (!offer) {
        offer = {
          bookingId: body.bookingId,
          candidateCaptainIds: [],
          rejectedCaptainIds: new Set<string>(),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          createdAt: nowIso(),
        };
        ctx.dispatchOffers.set(body.bookingId, offer);
      }
      offer.rejectedCaptainIds.add(captain.id);

      sendSuccess(
        res,
        {
          bookingId: body.bookingId,
          captainId: captain.id,
          rejected: true,
          reason: body.rejectionReason ?? null,
        },
        200,
        'Dispatch offer rejected'
      );
    })
  );

  return router;
}
