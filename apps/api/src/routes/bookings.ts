import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  bookingStatusSchema,
  cancelBookingSchema,
  createBookingSchema,
  paginationQuerySchema,
  serviceTypeSchema,
  type BookingRecord,
  type CancelledBy,
  type PaginatedResult,
} from '@ekride/shared';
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
import {
  broadcastBookingSnapshot,
  createBookingRecord,
  ensureWallet,
  transitionBookingStatus,
} from '../services/bookingService';
import { hydrateBooking } from '../services/mappers';

const uuidParamSchema = z.string().uuid('Invalid booking ID');

const historyQuerySchema = paginationQuerySchema.extend({
  status: bookingStatusSchema.optional(),
  serviceType: serviceTypeSchema.optional(),
  city: z.string().trim().max(80).optional(),
});

const updateStatusSchema = z.object({
  status: bookingStatusSchema,
  otp: z.string().trim().regex(/^[0-9]{4,6}$/).optional(),
  rideOtp: z.string().trim().regex(/^[0-9]{4,6}$/).optional(),
  actualDistanceKm: z.number().nonnegative().max(10000).optional(),
  actualDurationMin: z.number().int().nonnegative().max(10000).optional(),
});

export function createBookingsRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  router.post(
    '/bookings/create',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(createBookingSchema, req.body);
      const booking = createBookingRecord(ctx, req.authUser!.id, body);
      sendSuccess(res, booking, 201, 'Booking created');
    })
  );

  router.get(
    '/bookings/history',
    requireAuth(),
    asyncHandler((req, res) => {
      const query = parseSchema(historyQuerySchema, req.query);
      const user = req.authUser!;

      const conditions: string[] = [];
      const params: Array<string | number> = [];

      if (user.role === 'customer') {
        conditions.push('customer_id = ?');
        params.push(user.id);
      } else if (user.role === 'captain') {
        const cap = ctx.db
          .prepare('SELECT id FROM captains WHERE user_id = ?')
          .get(user.id) as { id: string } | undefined;
        if (!cap) {
          const empty: PaginatedResult<BookingRecord> = {
            items: [],
            page: query.page,
            limit: query.limit,
            total: 0,
            totalPages: 0,
          };
          sendSuccess(res, empty);
          return;
        }
        conditions.push('captain_id = ?');
        params.push(cap.id);
      }

      if (query.status) {
        conditions.push('status = ?');
        params.push(query.status);
      }
      if (query.serviceType) {
        conditions.push('service_type = ?');
        params.push(query.serviceType);
      }
      if (query.city) {
        conditions.push('LOWER(city) = LOWER(?)');
        params.push(query.city);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRow = ctx.db
        .prepare(`SELECT COUNT(*) as cnt FROM bookings ${whereSql}`)
        .get(...params) as { cnt: number };

      const offset = (query.page - 1) * query.limit;
      const rows = ctx.db
        .prepare(
          `SELECT * FROM bookings ${whereSql}
           ORDER BY created_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, query.limit, offset) as Record<string, unknown>[];

      const items = rows.map((r) => hydrateBooking(ctx.db, r, { viewerRole: user.role }));
      const result: PaginatedResult<BookingRecord> = {
        items,
        page: query.page,
        limit: query.limit,
        total: countRow.cnt,
        totalPages: Math.ceil(countRow.cnt / query.limit),
      };

      sendSuccess(res, result);
    })
  );

  router.get(
    '/bookings/:id',
    requireAuth(),
    asyncHandler((req, res) => {
      const bookingId = parseSchema(uuidParamSchema, req.params.id);
      const row = ctx.db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        throw notFound('Booking not found');
      }

      const user = req.authUser!;
      let assignedCaptainUserId: string | null = null;
      let captainSummary: Record<string, unknown> | null = null;

      if (row.captain_id) {
        const capRow = ctx.db
          .prepare(
            `SELECT c.id, c.user_id, c.vehicle_type, c.vehicle_make, c.vehicle_model,
                    c.vehicle_number, c.vehicle_color, c.current_lat, c.current_lng,
                    c.rating_avg, u.full_name, u.phone, u.country_code
             FROM captains c
             JOIN users u ON u.id = c.user_id
             WHERE c.id = ?`
          )
          .get(String(row.captain_id)) as Record<string, unknown> | undefined;
        if (capRow) {
          assignedCaptainUserId = String(capRow.user_id);
          captainSummary = {
            id: String(capRow.id),
            userId: String(capRow.user_id),
            fullName: capRow.full_name ? String(capRow.full_name) : null,
            phone: String(capRow.phone),
            countryCode: String(capRow.country_code),
            vehicleType: String(capRow.vehicle_type),
            vehicleMake: capRow.vehicle_make ? String(capRow.vehicle_make) : null,
            vehicleModel: capRow.vehicle_model ? String(capRow.vehicle_model) : null,
            vehicleNumber: capRow.vehicle_number ? String(capRow.vehicle_number) : null,
            vehicleColor: capRow.vehicle_color ? String(capRow.vehicle_color) : null,
            currentLat: capRow.current_lat != null ? Number(capRow.current_lat) : null,
            currentLng: capRow.current_lng != null ? Number(capRow.current_lng) : null,
            ratingAvg: Number(capRow.rating_avg),
          };
        }
      }

      const isAdmin = user.role === 'admin' || user.role === 'super_admin';
      const isCustomerOwner = String(row.customer_id) === user.id;
      const isAssignedCaptain = assignedCaptainUserId === user.id;

      if (!isAdmin && !isCustomerOwner && !isAssignedCaptain) {
        throw forbidden('You do not have permission to view this booking');
      }

      const customerRow = ctx.db
        .prepare('SELECT id, full_name, phone, country_code FROM users WHERE id = ?')
        .get(String(row.customer_id)) as Record<string, unknown> | undefined;

      const booking = hydrateBooking(ctx.db, row, { viewerRole: user.role });
      sendSuccess(res, {
        ...booking,
        captain: captainSummary,
        customer: customerRow
          ? {
              id: String(customerRow.id),
              fullName: customerRow.full_name ? String(customerRow.full_name) : null,
              phone: String(customerRow.phone),
              countryCode: String(customerRow.country_code),
            }
          : null,
      });
    })
  );

  router.post(
    '/bookings/:id/cancel',
    requireAuth(),
    asyncHandler((req, res) => {
      const bookingId = parseSchema(uuidParamSchema, req.params.id);
      const body = parseSchema(cancelBookingSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      const updated = withTransaction(ctx.db, () => {
        const row = ctx.db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as
          | Record<string, unknown>
          | undefined;
        if (!row) {
          throw notFound('Booking not found');
        }

        const isAdmin = user.role === 'admin' || user.role === 'super_admin';
        const isCustomerOwner = String(row.customer_id) === user.id;
        let isAssignedCaptain = false;
        if (row.captain_id) {
          const cap = ctx.db
            .prepare('SELECT user_id FROM captains WHERE id = ?')
            .get(String(row.captain_id)) as { user_id: string } | undefined;
          isAssignedCaptain = cap?.user_id === user.id;
        }

        if (!isAdmin && !isCustomerOwner && !isAssignedCaptain) {
          throw forbidden('Not authorized to cancel this booking');
        }

        const currentStatus = String(row.status);
        if (currentStatus === 'completed' || currentStatus === 'cancelled') {
          throw conflict(`Cannot cancel booking in '${currentStatus}' state`, 'CANNOT_CANCEL');
        }

        const actor: CancelledBy =
          user.role === 'admin' || user.role === 'super_admin'
            ? 'admin'
            : user.role === 'captain'
            ? 'captain'
            : 'customer';

        let cancellationFee = 0;
        if (actor === 'customer' && currentStatus !== 'searching') {
          const pricingRow = ctx.db
            .prepare(
              `SELECT cancellation_fee FROM city_pricing
               WHERE LOWER(city) = LOWER(?) AND service_type = ? AND vehicle_type = ? LIMIT 1`
            )
            .get(String(row.city), String(row.service_type), String(row.vehicle_type)) as
            | { cancellation_fee: number }
            | undefined;
          cancellationFee = pricingRow?.cancellation_fee ?? 0;

          if (cancellationFee > 0) {
            const wallet = ensureWallet(ctx.db, String(row.customer_id));
            if (wallet.is_frozen === 0 && wallet.balance >= cancellationFee) {
              const before = roundMoney(wallet.balance);
              const after = roundMoney(before - cancellationFee);
              ctx.db
                .prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE id = ?')
                .run(after, now, wallet.id);

              ctx.db
                .prepare(
                  `INSERT INTO wallet_transactions (
                    id, wallet_id, booking_id, tx_type, category, amount,
                    balance_before, balance_after, status, reference_id, description, created_at
                  ) VALUES (?, ?, ?, 'debit', 'penalty', ?, ?, ?, 'completed', ?, ?, ?)`
                )
                .run(
                  crypto.randomUUID(),
                  wallet.id,
                  bookingId,
                  cancellationFee,
                  before,
                  after,
                  String(row.booking_code),
                  `Cancellation fee for ${String(row.booking_code)}`,
                  now
                );
            }
          }
        }

        ctx.db
          .prepare(
            `UPDATE bookings
             SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?,
                 cancellation_reason = ?, cancellation_fee = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(now, actor, body.reason, cancellationFee, now, bookingId);

        if (row.captain_id) {
          ctx.db
            .prepare('UPDATE captains SET is_available = 1, updated_at = ? WHERE id = ?')
            .run(now, String(row.captain_id));
        }

        const updatedRow = ctx.db
          .prepare('SELECT * FROM bookings WHERE id = ?')
          .get(bookingId) as Record<string, unknown>;
        return hydrateBooking(ctx.db, updatedRow, { viewerRole: user.role });
      });

      broadcastBookingSnapshot(ctx, updated);
      sendSuccess(res, updated, 200, 'Booking cancelled');
    })
  );

  router.patch(
    '/bookings/:id/status',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const bookingId = parseSchema(uuidParamSchema, req.params.id);
      const body = parseSchema(updateStatusSchema, req.body);
      const user = req.authUser!;

      const row = ctx.db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        throw notFound('Booking not found');
      }

      if (user.role === 'captain') {
        const cap = ctx.db
          .prepare('SELECT id FROM captains WHERE user_id = ?')
          .get(user.id) as { id: string } | undefined;
        if (!cap || String(row.captain_id) !== cap.id) {
          throw forbidden('Only the assigned captain can update this booking status');
        }
      }

      if (body.status === 'cancelled') {
        throw badRequest('Use POST /bookings/:id/cancel to cancel a booking', 'USE_CANCEL_ENDPOINT');
      }

      const updated = transitionBookingStatus(ctx, {
        bookingId,
        nextStatus: body.status,
        actorRole: user.role,
        otp: body.otp ?? body.rideOtp,
        actualDistanceKm: body.actualDistanceKm,
        actualDurationMin: body.actualDurationMin,
      });

      sendSuccess(res, updated, 200, `Booking status updated to ${updated.status}`);
    })
  );

  return router;
}
