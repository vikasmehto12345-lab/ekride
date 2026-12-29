import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  adminRefundSchema,
  approveCaptainSchema,
  createCouponSchema,
  type AdminDashboardMetrics,
} from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso, roundMoney, withTransaction } from '../db';
import {
  asyncHandler,
  badRequest,
  conflict,
  notFound,
  parseSchema,
  sendSuccess,
} from '../errors';
import { createRequireAuth } from '../middleware/auth';
import { ensureWallet } from '../services/bookingService';
import {
  hydrateBooking,
  mapCaptainProfile,
  mapCoupon,
  mapKycDoc,
  mapPayment,
  mapSupportTicket,
} from '../services/mappers';

export function createAdminRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAdmin = createRequireAuth(ctx)('admin', 'super_admin');

  router.get(
    '/admin/dashboard',
    requireAdmin,
    asyncHandler((_req, res) => {
      const todayStart = new Date();
      todayStart.setUTCHours(0, 0, 0, 0);
      const todayIso = todayStart.toISOString();

      const activeRow = ctx.db
        .prepare(
          `SELECT COUNT(*) as cnt FROM bookings
           WHERE status IN ('searching', 'assigned', 'arriving', 'picked_up', 'in_transit')`
        )
        .get() as { cnt: number };

      const completedTodayRow = ctx.db
        .prepare(
          `SELECT COUNT(*) as cnt, COALESCE(SUM(COALESCE(final_fare, estimated_fare)), 0) as rev
           FROM bookings
           WHERE status = 'completed' AND completed_at >= ?`
        )
        .get(todayIso) as { cnt: number; rev: number };

      const onlineCapsRow = ctx.db
        .prepare(
          `SELECT COUNT(*) as cnt FROM captains
           WHERE is_online = 1 AND kyc_status = 'approved'`
        )
        .get() as { cnt: number };

      const pendingKycRow = ctx.db
        .prepare(
          `SELECT COUNT(*) as cnt FROM captains
           WHERE kyc_status IN ('pending', 'under_review')`
        )
        .get() as { cnt: number };

      const openTicketsRow = ctx.db
        .prepare(
          `SELECT COUNT(*) as cnt FROM support_tickets
           WHERE status IN ('open', 'in_progress', 'waiting_user')`
        )
        .get() as { cnt: number };

      const paymentStats = ctx.db
        .prepare(
          `SELECT
             SUM(CASE WHEN status IN ('paid', 'refunded', 'partially_refunded') THEN 1 ELSE 0 END) as paid_cnt,
             SUM(CASE WHEN status IN ('paid', 'failed', 'refunded', 'partially_refunded') THEN 1 ELSE 0 END) as finalized_cnt
           FROM payments`
        )
        .get() as { paid_cnt: number | null; finalized_cnt: number | null };

      const finalized = paymentStats.finalized_cnt ?? 0;
      const paid = paymentStats.paid_cnt ?? 0;
      const paymentSuccessRatePct =
        finalized > 0 ? roundMoney((paid / finalized) * 100) : 100;

      const metrics: AdminDashboardMetrics = {
        activeBookings: activeRow.cnt,
        completedBookingsToday: completedTodayRow.cnt,
        onlineCaptains: onlineCapsRow.cnt,
        pendingKycApprovals: pendingKycRow.cnt,
        openSupportTickets: openTicketsRow.cnt,
        grossRevenueToday: roundMoney(completedTodayRow.rev),
        paymentSuccessRatePct,
        currency: 'INR',
      };

      const bookingRows = ctx.db
        .prepare(
          `SELECT b.*,
                  cu.full_name as customer_name, cu.phone as customer_phone,
                  cap_u.full_name as captain_name, cap_u.phone as captain_phone,
                  cap.vehicle_number as captain_vehicle_number
           FROM bookings b
           LEFT JOIN users cu ON cu.id = b.customer_id
           LEFT JOIN captains cap ON cap.id = b.captain_id
           LEFT JOIN users cap_u ON cap_u.id = cap.user_id
           ORDER BY b.created_at DESC
           LIMIT 30`
        )
        .all() as Record<string, unknown>[];

      const recentBookings = bookingRows.map((row) => ({
        ...hydrateBooking(ctx.db, row, { viewerRole: 'super_admin' }),
        customerName: row.customer_name ? String(row.customer_name) : null,
        customerPhone: row.customer_phone ? String(row.customer_phone) : null,
        captainName: row.captain_name ? String(row.captain_name) : null,
        captainPhone: row.captain_phone ? String(row.captain_phone) : null,
        captainVehicleNumber: row.captain_vehicle_number
          ? String(row.captain_vehicle_number)
          : null,
      }));

      const captainRows = ctx.db
        .prepare(
          `SELECT c.*, u.full_name, u.phone, u.country_code, u.email
           FROM captains c
           JOIN users u ON u.id = c.user_id
           ORDER BY
             CASE WHEN c.kyc_status IN ('pending', 'under_review') THEN 0 ELSE 1 END,
             c.created_at DESC`
        )
        .all() as Record<string, unknown>[];

      const allDocRows = ctx.db
        .prepare('SELECT * FROM captain_kyc_docs ORDER BY created_at DESC')
        .all() as Record<string, unknown>[];
      const docsByCaptain = new Map<string, ReturnType<typeof mapKycDoc>[]>();
      for (const docRow of allDocRows) {
        const mapped = mapKycDoc(docRow);
        const list = docsByCaptain.get(mapped.captainId) ?? [];
        list.push(mapped);
        docsByCaptain.set(mapped.captainId, list);
      }

      const captains = captainRows.map((row) => ({
        ...mapCaptainProfile(row),
        fullName: row.full_name ? String(row.full_name) : null,
        phone: String(row.phone),
        countryCode: String(row.country_code),
        email: row.email ? String(row.email) : null,
        kycDocs: docsByCaptain.get(String(row.id)) ?? [],
      }));

      const pendingCaptains = captains.filter(
        (c) => c.kycStatus === 'pending' || c.kycStatus === 'under_review'
      );

      const couponRows = ctx.db
        .prepare('SELECT * FROM coupons ORDER BY created_at DESC')
        .all() as Record<string, unknown>[];

      const paymentRows = ctx.db
        .prepare(
          `SELECT p.*, b.booking_code, u.full_name as user_name, u.phone as user_phone
           FROM payments p
           LEFT JOIN bookings b ON b.id = p.booking_id
           LEFT JOIN users u ON u.id = p.user_id
           ORDER BY p.created_at DESC
           LIMIT 30`
        )
        .all() as Record<string, unknown>[];

      const ticketRows = ctx.db
        .prepare(
          `SELECT t.*, u.full_name as user_name, u.phone as user_phone, b.booking_code
           FROM support_tickets t
           LEFT JOIN users u ON u.id = t.user_id
           LEFT JOIN bookings b ON b.id = t.booking_id
           ORDER BY t.created_at DESC
           LIMIT 30`
        )
        .all() as Record<string, unknown>[];

      sendSuccess(res, {
        metrics,
        recentBookings,
        captains,
        pendingCaptains,
        coupons: couponRows.map(mapCoupon),
        payments: paymentRows.map((row) => ({
          ...mapPayment(row),
          bookingCode: row.booking_code ? String(row.booking_code) : null,
          userName: row.user_name ? String(row.user_name) : null,
          userPhone: row.user_phone ? String(row.user_phone) : null,
        })),
        tickets: ticketRows.map((row) => ({
          ...mapSupportTicket(row),
          userName: row.user_name ? String(row.user_name) : null,
          userPhone: row.user_phone ? String(row.user_phone) : null,
          bookingCode: row.booking_code ? String(row.booking_code) : null,
        })),
      });
    })
  );

  router.post(
    '/admin/captain/approve',
    requireAdmin,
    asyncHandler((req, res) => {
      const body = parseSchema(approveCaptainSchema, req.body);
      const adminId = req.authUser!.id;
      const now = nowIso();

      const updated = withTransaction(ctx.db, () => {
        const capRow = ctx.db
          .prepare('SELECT * FROM captains WHERE id = ?')
          .get(body.captainId) as Record<string, unknown> | undefined;
        if (!capRow) {
          throw notFound('Captain not found');
        }

        if (body.decision === 'rejected' && !body.rejectionReason) {
          throw badRequest(
            'rejectionReason is required when rejecting a captain',
            'REJECTION_REASON_REQUIRED'
          );
        }

        const isOnline =
          body.decision === 'approved' ? Number(capRow.is_online) : 0;

        ctx.db
          .prepare(
            `UPDATE captains
             SET kyc_status = ?,
                 kyc_rejection_reason = ?,
                 approved_by = ?,
                 approved_at = ?,
                 is_online = ?,
                 updated_at = ?
             WHERE id = ?`
          )
          .run(
            body.decision,
            body.decision === 'approved' ? null : body.rejectionReason ?? null,
            adminId,
            body.decision === 'approved' ? now : null,
            isOnline,
            now,
            body.captainId
          );

        if (body.docDecisions && body.docDecisions.length > 0) {
          const updateDocStmt = ctx.db.prepare(
            `UPDATE captain_kyc_docs
             SET status = ?, reviewer_id = ?, rejection_reason = ?, updated_at = ?
             WHERE id = ? AND captain_id = ?`
          );
          for (const d of body.docDecisions) {
            updateDocStmt.run(
              d.status,
              adminId,
              d.rejectionReason ?? null,
              now,
              d.docId,
              body.captainId
            );
          }
        } else if (body.decision === 'approved') {
          ctx.db
            .prepare(
              `UPDATE captain_kyc_docs
               SET status = 'approved', reviewer_id = ?, rejection_reason = NULL, updated_at = ?
               WHERE captain_id = ? AND status IN ('pending', 'under_review')`
            )
            .run(adminId, now, body.captainId);
        } else if (body.decision === 'rejected') {
          ctx.db
            .prepare(
              `UPDATE captain_kyc_docs
               SET status = 'rejected', reviewer_id = ?, rejection_reason = ?, updated_at = ?
               WHERE captain_id = ? AND status IN ('pending', 'under_review')`
            )
            .run(adminId, body.rejectionReason ?? null, now, body.captainId);
        }

        ctx.db
          .prepare(
            `INSERT INTO notifications (
              id, user_id, channel, type, title, body, data, is_read, sent_at, created_at
            ) VALUES (?, ?, 'push', 'kyc_status_update', ?, ?, ?, 0, ?, ?)`
          )
          .run(
            crypto.randomUUID(),
            String(capRow.user_id),
            `KYC ${body.decision.toUpperCase()}`,
            body.decision === 'approved'
              ? 'Your Ekride Captain KYC has been approved. You can now go online!'
              : `Your KYC status was updated to ${body.decision}: ${body.rejectionReason ?? 'See support'}`,
            JSON.stringify({ captainId: body.captainId, decision: body.decision }),
            now,
            now
          );

        const freshCap = ctx.db
          .prepare('SELECT * FROM captains WHERE id = ?')
          .get(body.captainId) as Record<string, unknown>;
        const docs = ctx.db
          .prepare('SELECT * FROM captain_kyc_docs WHERE captain_id = ?')
          .all(body.captainId) as Record<string, unknown>[];

        return {
          ...mapCaptainProfile(freshCap),
          kycDocs: docs.map(mapKycDoc),
        };
      });

      sendSuccess(res, updated, 200, `Captain KYC ${body.decision}`);
    })
  );

  router.post(
    '/admin/coupon/create',
    requireAdmin,
    asyncHandler((req, res) => {
      const body = parseSchema(createCouponSchema, req.body);
      const now = nowIso();

      const existing = ctx.db
        .prepare('SELECT id FROM coupons WHERE UPPER(code) = UPPER(?)')
        .get(body.code);
      if (existing) {
        throw conflict(`Coupon code '${body.code}' already exists`, 'COUPON_EXISTS');
      }

      const validFrom = body.validFrom ?? now;
      if (Date.parse(body.validUntil) <= Date.parse(validFrom)) {
        throw badRequest('validUntil must be later than validFrom', 'INVALID_DATE_RANGE');
      }

      const id = crypto.randomUUID();
      ctx.db
        .prepare(
          `INSERT INTO coupons (
            id, code, title, description, discount_type, discount_value,
            max_discount, min_order_amount, service_types, city,
            usage_limit, per_user_limit, used_count, valid_from, valid_until,
            is_active, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          body.code,
          body.title,
          body.description ?? null,
          body.discountType,
          body.discountValue,
          body.maxDiscount ?? null,
          body.minOrderAmount,
          body.serviceTypes ? JSON.stringify(body.serviceTypes) : null,
          body.city ?? null,
          body.usageLimit ?? null,
          body.perUserLimit,
          validFrom,
          body.validUntil,
          body.isActive ? 1 : 0,
          req.authUser!.id,
          now,
          now
        );

      const created = ctx.db.prepare('SELECT * FROM coupons WHERE id = ?').get(id) as Record<
        string,
        unknown
      >;
      sendSuccess(res, mapCoupon(created), 201, 'Coupon created');
    })
  );

  router.post(
    '/admin/refund',
    requireAdmin,
    asyncHandler((req, res) => {
      const body = parseSchema(adminRefundSchema, req.body);
      const adminId = req.authUser!.id;
      const now = nowIso();

      const updated = withTransaction(ctx.db, () => {
        const payment = ctx.db
          .prepare('SELECT * FROM payments WHERE id = ?')
          .get(body.paymentId) as Record<string, unknown> | undefined;

        if (!payment) {
          throw notFound('Payment not found');
        }

        const paymentBookingId = payment.booking_id ? String(payment.booking_id) : null;
        if (body.bookingId && body.bookingId !== paymentBookingId) {
          throw badRequest(
            'Provided bookingId does not match the payment booking_id',
            'BOOKING_MISMATCH'
          );
        }

        const status = String(payment.status);
        if (status !== 'paid' && status !== 'partially_refunded') {
          throw badRequest(
            `Cannot refund payment in '${status}' state`,
            'INVALID_PAYMENT_STATE'
          );
        }

        const totalAmount = Number(payment.amount);
        const alreadyRefunded = Number(payment.refund_amount);
        const remainingRefundable = roundMoney(totalAmount - alreadyRefunded);

        if (body.amount > remainingRefundable) {
          throw badRequest(
            `Refund amount (${body.amount}) exceeds refundable balance (${remainingRefundable})`,
            'REFUND_EXCEEDS_PAYMENT'
          );
        }

        const newRefundTotal = roundMoney(alreadyRefunded + body.amount);
        const nextStatus =
          newRefundTotal >= totalAmount ? 'refunded' : 'partially_refunded';

        ctx.db
          .prepare(
            `UPDATE payments
             SET refund_amount = ?, status = ?, refund_reason = ?,
                 refunded_by = ?, refunded_at = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(newRefundTotal, nextStatus, body.reason, adminId, now, now, body.paymentId);

        if (paymentBookingId) {
          ctx.db
            .prepare('UPDATE bookings SET payment_status = ?, updated_at = ? WHERE id = ?')
            .run(nextStatus, now, paymentBookingId);
        }

        if (body.refundToWallet) {
          const wallet = ensureWallet(ctx.db, String(payment.user_id));
          const before = roundMoney(wallet.balance);
          const after = roundMoney(before + body.amount);

          ctx.db
            .prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE id = ?')
            .run(after, now, wallet.id);

          ctx.db
            .prepare(
              `INSERT INTO wallet_transactions (
                id, wallet_id, booking_id, payment_id, tx_type, category,
                amount, balance_before, balance_after, status, reference_id, description, created_at
              ) VALUES (?, ?, ?, ?, 'credit', 'refund', ?, ?, ?, 'completed', ?, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              wallet.id,
              paymentBookingId,
              body.paymentId,
              body.amount,
              before,
              after,
              `REF-${body.paymentId.slice(0, 8).toUpperCase()}`,
              `Admin refund: ${body.reason}`,
              now
            );
        }

        const fresh = ctx.db
          .prepare('SELECT * FROM payments WHERE id = ?')
          .get(body.paymentId) as Record<string, unknown>;
        return mapPayment(fresh);
      });

      sendSuccess(res, updated, 200, 'Refund issued successfully');
    })
  );

  router.post(
    '/admin/captain/settle-cash',
    requireAdmin,
    asyncHandler((req, res) => {
      const settleSchema = z.object({
        captainId: z.string().uuid(),
        amount: z.number().positive().optional(),
      });
      const body = parseSchema(settleSchema, req.body);
      const now = nowIso();

      const capRow = ctx.db
        .prepare('SELECT id, cash_in_hand FROM captains WHERE id = ? LIMIT 1')
        .get(body.captainId) as { id: string; cash_in_hand: number } | undefined;

      if (!capRow) {
        throw notFound('Captain not found');
      }

      const currentCash = roundMoney(Number(capRow.cash_in_hand ?? 0));
      const nextCash =
        body.amount !== undefined ? Math.max(0, roundMoney(currentCash - body.amount)) : 0;

      ctx.db
        .prepare('UPDATE captains SET cash_in_hand = ?, updated_at = ? WHERE id = ?')
        .run(nextCash, now, body.captainId);

      sendSuccess(
        res,
        {
          captainId: body.captainId,
          previousCashInHand: currentCash,
          cashInHand: nextCash,
          unlocked: nextCash < 1000,
        },
        200,
        'Captain cash settled successfully'
      );
    })
  );

  return router;
}
