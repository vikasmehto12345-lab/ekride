import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  adminRefundSchema,
  approveCaptainSchema,
  createCouponSchema,
  haversineKm,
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
import {
  listCityZonesCached,
  logAdminAudit,
  mapCityZone,
} from '../services/zoneService';

export function createAdminRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAdmin = createRequireAuth(ctx)('admin', 'super_admin');
  const lookupAdminEmail = (id: string): string | null =>
    (
      ctx.db.prepare('SELECT email FROM users WHERE id = ?').get(id) as
        | { email?: string | null }
        | undefined
    )?.email ?? null;

  router.get(
    '/admin/dashboard',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const rawCity = typeof req.query.city === 'string' ? req.query.city.trim() : '';
      const cityFilter = rawCity && rawCity.toLowerCase() !== 'all' ? rawCity : null;
      const cacheKey = `admin:dashboard:${(cityFilter ?? 'all').toLowerCase()}`;
      const cached = await ctx.cache.getJson<Record<string, unknown>>(cacheKey);
      if (cached) {
        sendSuccess(res, cached);
        return;
      }

      const todayStart = new Date();
      todayStart.setUTCHours(0, 0, 0, 0);
      const todayIso = todayStart.toISOString();

      const cityZones = await listCityZonesCached(ctx.db, ctx.cache);
      const matchedZone = cityFilter
        ? cityZones.find((z) => z.city.toLowerCase() === cityFilter.toLowerCase()) ?? null
        : null;

      const activeRow = (cityFilter
        ? ctx.db
            .prepare(
              `SELECT COUNT(*) as cnt FROM bookings
               WHERE LOWER(city) = LOWER(?)
                 AND status IN ('searching', 'assigned', 'arriving', 'picked_up', 'in_transit')`
            )
            .get(cityFilter)
        : ctx.db
            .prepare(
              `SELECT COUNT(*) as cnt FROM bookings
               WHERE status IN ('searching', 'assigned', 'arriving', 'picked_up', 'in_transit')`
            )
            .get()) as { cnt: number };

      const completedTodayRow = (cityFilter
        ? ctx.db
            .prepare(
              `SELECT COUNT(*) as cnt, COALESCE(SUM(COALESCE(final_fare, estimated_fare)), 0) as rev
               FROM bookings
               WHERE LOWER(city) = LOWER(?) AND status = 'completed' AND completed_at >= ?`
            )
            .get(cityFilter, todayIso)
        : ctx.db
            .prepare(
              `SELECT COUNT(*) as cnt, COALESCE(SUM(COALESCE(final_fare, estimated_fare)), 0) as rev
               FROM bookings
               WHERE status = 'completed' AND completed_at >= ?`
            )
            .get(todayIso)) as { cnt: number; rev: number };

      const openTicketsRow = (cityFilter
        ? ctx.db
            .prepare(
              `SELECT COUNT(*) as cnt FROM support_tickets t
               LEFT JOIN bookings b ON b.id = t.booking_id
               WHERE LOWER(b.city) = LOWER(?)
                 AND t.status IN ('open', 'in_progress', 'waiting_user')`
            )
            .get(cityFilter)
        : ctx.db
            .prepare(
              `SELECT COUNT(*) as cnt FROM support_tickets
               WHERE status IN ('open', 'in_progress', 'waiting_user')`
            )
            .get()) as { cnt: number };

      const paymentStats = (cityFilter
        ? ctx.db
            .prepare(
              `SELECT
                 SUM(CASE WHEN p.status IN ('paid', 'refunded', 'partially_refunded') THEN 1 ELSE 0 END) as paid_cnt,
                 SUM(CASE WHEN p.status IN ('paid', 'failed', 'refunded', 'partially_refunded') THEN 1 ELSE 0 END) as finalized_cnt
               FROM payments p
               LEFT JOIN bookings b ON b.id = p.booking_id
               WHERE LOWER(b.city) = LOWER(?)`
            )
            .get(cityFilter)
        : ctx.db
            .prepare(
              `SELECT
                 SUM(CASE WHEN status IN ('paid', 'refunded', 'partially_refunded') THEN 1 ELSE 0 END) as paid_cnt,
                 SUM(CASE WHEN status IN ('paid', 'failed', 'refunded', 'partially_refunded') THEN 1 ELSE 0 END) as finalized_cnt
               FROM payments`
            )
            .get()) as { paid_cnt: number | null; finalized_cnt: number | null };

      const finalized = paymentStats.finalized_cnt ?? 0;
      const paid = paymentStats.paid_cnt ?? 0;
      const paymentSuccessRatePct =
        finalized > 0 ? roundMoney((paid / finalized) * 100) : 100;

      const bookingRows = (cityFilter
        ? ctx.db
            .prepare(
              `SELECT b.*,
                      cu.full_name as customer_name, cu.phone as customer_phone,
                      cap_u.full_name as captain_name, cap_u.phone as captain_phone,
                      cap.vehicle_number as captain_vehicle_number
               FROM bookings b
               LEFT JOIN users cu ON cu.id = b.customer_id
               LEFT JOIN captains cap ON cap.id = b.captain_id
               LEFT JOIN users cap_u ON cap_u.id = cap.user_id
               WHERE LOWER(b.city) = LOWER(?)
               ORDER BY b.created_at DESC
               LIMIT 30`
            )
            .all(cityFilter)
        : ctx.db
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
            .all()) as Record<string, unknown>[];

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

      const cityCaptainIds = cityFilter
        ? new Set(
            (
              ctx.db
                .prepare(
                  `SELECT DISTINCT captain_id FROM bookings
                   WHERE LOWER(city) = LOWER(?) AND captain_id IS NOT NULL`
                )
                .all(cityFilter) as Array<{ captain_id: string }>
            ).map((r) => r.captain_id)
          )
        : null;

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

      const allCaptains = captainRows.map((row) => ({
        ...mapCaptainProfile(row),
        cashInHand: roundMoney(Number(row.cash_in_hand ?? 0)),
        fullName: row.full_name ? String(row.full_name) : null,
        phone: String(row.phone),
        countryCode: String(row.country_code),
        email: row.email ? String(row.email) : null,
        kycDocs: docsByCaptain.get(String(row.id)) ?? [],
      }));

      const captains = cityFilter
        ? allCaptains.filter((c) => {
            if (cityCaptainIds?.has(c.id)) return true;
            if (matchedZone && c.currentLat !== null && c.currentLng !== null) {
              return (
                haversineKm(
                  { lat: matchedZone.centerLat, lng: matchedZone.centerLng },
                  { lat: c.currentLat, lng: c.currentLng }
                ) <= Math.max(matchedZone.serviceRadiusKm * 1.5, 35)
              );
            }
            return c.currentLat === null && c.currentLng === null;
          })
        : allCaptains;

      const onlineCaptainsCount = captains.filter(
        (c) => c.isOnline && c.kycStatus === 'approved'
      ).length;
      const pendingCaptains = captains.filter(
        (c) => c.kycStatus === 'pending' || c.kycStatus === 'under_review'
      );

      const metrics: AdminDashboardMetrics = {
        activeBookings: activeRow.cnt,
        completedBookingsToday: completedTodayRow.cnt,
        onlineCaptains: onlineCaptainsCount,
        pendingKycApprovals: pendingCaptains.length,
        openSupportTickets: openTicketsRow.cnt,
        grossRevenueToday: roundMoney(completedTodayRow.rev),
        paymentSuccessRatePct,
        currency: 'INR',
      };

      const couponRows = (cityFilter
        ? ctx.db
            .prepare(
              `SELECT * FROM coupons
               WHERE city IS NULL OR LOWER(city) = LOWER(?)
               ORDER BY created_at DESC`
            )
            .all(cityFilter)
        : ctx.db
            .prepare('SELECT * FROM coupons ORDER BY created_at DESC')
            .all()) as Record<string, unknown>[];

      const paymentRows = (cityFilter
        ? ctx.db
            .prepare(
              `SELECT p.*, b.booking_code, u.full_name as user_name, u.phone as user_phone
               FROM payments p
               LEFT JOIN bookings b ON b.id = p.booking_id
               LEFT JOIN users u ON u.id = p.user_id
               WHERE LOWER(b.city) = LOWER(?)
               ORDER BY p.created_at DESC
               LIMIT 30`
            )
            .all(cityFilter)
        : ctx.db
            .prepare(
              `SELECT p.*, b.booking_code, u.full_name as user_name, u.phone as user_phone
               FROM payments p
               LEFT JOIN bookings b ON b.id = p.booking_id
               LEFT JOIN users u ON u.id = p.user_id
               ORDER BY p.created_at DESC
               LIMIT 30`
            )
            .all()) as Record<string, unknown>[];

      const ticketRows = (cityFilter
        ? ctx.db
            .prepare(
              `SELECT t.*, u.full_name as user_name, u.phone as user_phone, b.booking_code
               FROM support_tickets t
               LEFT JOIN users u ON u.id = t.user_id
               LEFT JOIN bookings b ON b.id = t.booking_id
               WHERE LOWER(b.city) = LOWER(?)
               ORDER BY t.created_at DESC
               LIMIT 30`
            )
            .all(cityFilter)
        : ctx.db
            .prepare(
              `SELECT t.*, u.full_name as user_name, u.phone as user_phone, b.booking_code
               FROM support_tickets t
               LEFT JOIN users u ON u.id = t.user_id
               LEFT JOIN bookings b ON b.id = t.booking_id
               ORDER BY t.created_at DESC
               LIMIT 30`
            )
            .all()) as Record<string, unknown>[];

      const auditRows = ctx.db
        .prepare('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 30')
        .all() as Record<string, unknown>[];

      const adRows = ctx.db
        .prepare('SELECT * FROM sticker_ads ORDER BY priority DESC, updated_at DESC')
        .all() as Record<string, unknown>[];
      const { mapStickerAd } = await import('./ads');

      const requiredSet = ['driving_license', 'vehicle_rc', 'aadhaar_or_id', 'profile_selfie'];
      const enrichedCaptains = captains.map((cap) => {
        const uploadedTypes = new Set(cap.kycDocs.map((d) => d.docType));
        const docsCompleted = requiredSet.every((t) => uploadedTypes.has(t as typeof cap.kycDocs[number]['docType']));
        return { ...cap, docsCompleted };
      });
      const enrichedPendingCaptains = enrichedCaptains.filter(
        (c) => c.kycStatus === 'pending' || c.kycStatus === 'under_review'
      );

      const cityNamesSet = new Set<string>(cityZones.map((z) => z.city));
      const bookingCities = ctx.db
        .prepare('SELECT DISTINCT city FROM bookings WHERE city IS NOT NULL')
        .all() as Array<{ city: string }>;
      for (const row of bookingCities) {
        if (row.city) cityNamesSet.add(row.city);
      }

      const payload = {
        activeCityFilter: cityFilter ?? 'all',
        cities: Array.from(cityNamesSet),
        cityZones,
        metrics,
        recentBookings,
        captains: enrichedCaptains,
        pendingCaptains: enrichedPendingCaptains,
        coupons: couponRows.map(mapCoupon),
        stickerAds: adRows.map(mapStickerAd),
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
        auditLogs: auditRows.map((row) => ({
          id: String(row.id),
          adminId: String(row.admin_id),
          adminEmail: row.admin_email ? String(row.admin_email) : null,
          action: String(row.action),
          targetType: String(row.target_type),
          targetId: row.target_id ? String(row.target_id) : null,
          city: row.city ? String(row.city) : null,
          details: row.details ? JSON.parse(String(row.details)) : {},
          ipAddress: row.ip_address ? String(row.ip_address) : null,
          createdAt: String(row.created_at),
        })),
      };

      await ctx.cache.setJson(cacheKey, payload, 10);
      sendSuccess(res, payload);
    })
  );

  router.post(
    '/admin/captain/approve',
    requireAdmin,
    asyncHandler(async (req, res) => {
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

      logAdminAudit(ctx.db, {
        adminId,
        adminEmail: lookupAdminEmail(req.authUser!.id),
        action: `captain_kyc_${body.decision}`,
        targetType: 'captain',
        targetId: body.captainId,
        details: { rejectionReason: body.rejectionReason ?? null },
        ipAddress: req.ip,
      });
      await ctx.cache.delPrefix('admin:dashboard:');

      sendSuccess(res, updated, 200, `Captain KYC ${body.decision}`);
    })
  );

  router.post(
    '/admin/coupon/create',
    requireAdmin,
    asyncHandler(async (req, res) => {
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
      logAdminAudit(ctx.db, {
        adminId: req.authUser!.id,
        adminEmail: lookupAdminEmail(req.authUser!.id),
        action: 'coupon_created',
        targetType: 'coupon',
        targetId: id,
        city: body.city ?? null,
        details: { code: body.code, discountType: body.discountType, discountValue: body.discountValue },
        ipAddress: req.ip,
      });
      await ctx.cache.delPrefix('admin:dashboard:');

      sendSuccess(res, mapCoupon(created), 201, 'Coupon created');
    })
  );

  router.post(
    '/admin/refund',
    requireAdmin,
    asyncHandler(async (req, res) => {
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

      logAdminAudit(ctx.db, {
        adminId,
        adminEmail: lookupAdminEmail(req.authUser!.id),
        action: 'payment_refunded',
        targetType: 'payment',
        targetId: body.paymentId,
        details: { amount: body.amount, reason: body.reason },
        ipAddress: req.ip,
      });
      await ctx.cache.delPrefix('admin:dashboard:');

      sendSuccess(res, updated, 200, 'Refund issued successfully');
    })
  );

  router.post(
    '/admin/captain/settle-cash',
    requireAdmin,
    asyncHandler(async (req, res) => {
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

      logAdminAudit(ctx.db, {
        adminId: req.authUser!.id,
        adminEmail: lookupAdminEmail(req.authUser!.id),
        action: 'captain_cash_settled',
        targetType: 'captain',
        targetId: body.captainId,
        details: { previousCashInHand: currentCash, cashInHand: nextCash },
        ipAddress: req.ip,
      });
      await ctx.cache.delPrefix('admin:dashboard:');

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

  router.get(
    '/admin/zones',
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const zones = await listCityZonesCached(ctx.db, ctx.cache);
      sendSuccess(res, zones);
    })
  );

  router.post(
    '/admin/zones/upsert',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const upsertZoneSchema = z.object({
        id: z.string().uuid().optional(),
        city: z.string().trim().min(2).max(80),
        centerLat: z.number().min(-90).max(90),
        centerLng: z.number().min(-180).max(180),
        serviceRadiusKm: z.number().min(1).max(200),
        isActive: z.boolean().default(true),
        isLocked: z.boolean().default(false),
        lockExclusive: z.boolean().default(false),
        cityHeadName: z.string().trim().max(120).nullable().optional(),
        cityHeadPhone: z.string().trim().max(25).nullable().optional(),
        cityHeadEmail: z.string().trim().email().nullable().optional().or(z.literal('')),
      });
      const body = parseSchema(upsertZoneSchema, req.body);
      const now = nowIso();

      const saved = withTransaction(ctx.db, () => {
        if (body.lockExclusive) {
          ctx.db.prepare('UPDATE city_zones SET lock_exclusive = 0, updated_at = ?').run(now);
        }

        const existing = (body.id
          ? ctx.db.prepare('SELECT * FROM city_zones WHERE id = ?').get(body.id)
          : ctx.db
              .prepare('SELECT * FROM city_zones WHERE LOWER(city) = LOWER(?)')
              .get(body.city)) as Record<string, unknown> | undefined;

        const cleanHeadEmail =
          body.cityHeadEmail && body.cityHeadEmail.trim() !== ''
            ? body.cityHeadEmail.trim()
            : null;

        if (existing) {
          ctx.db
            .prepare(
              `UPDATE city_zones
               SET city = ?, center_lat = ?, center_lng = ?, service_radius_km = ?,
                   is_active = ?, is_locked = ?, lock_exclusive = ?,
                   city_head_name = ?, city_head_phone = ?, city_head_email = ?,
                   updated_at = ?
               WHERE id = ?`
            )
            .run(
              body.city,
              body.centerLat,
              body.centerLng,
              body.serviceRadiusKm,
              body.isActive ? 1 : 0,
              body.isLocked ? 1 : 0,
              body.lockExclusive ? 1 : 0,
              body.cityHeadName ?? null,
              body.cityHeadPhone ?? null,
              cleanHeadEmail,
              now,
              String(existing.id)
            );
          const fresh = ctx.db
            .prepare('SELECT * FROM city_zones WHERE id = ?')
            .get(String(existing.id)) as Record<string, unknown>;
          return mapCityZone(fresh);
        }

        const id = crypto.randomUUID();
        ctx.db
          .prepare(
            `INSERT INTO city_zones (
              id, city, center_lat, center_lng, service_radius_km,
              is_active, is_locked, lock_exclusive,
              city_head_name, city_head_phone, city_head_email,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            body.city,
            body.centerLat,
            body.centerLng,
            body.serviceRadiusKm,
            body.isActive ? 1 : 0,
            body.isLocked ? 1 : 0,
            body.lockExclusive ? 1 : 0,
            body.cityHeadName ?? null,
            body.cityHeadPhone ?? null,
            cleanHeadEmail,
            now,
            now
          );
        const fresh = ctx.db
          .prepare('SELECT * FROM city_zones WHERE id = ?')
          .get(id) as Record<string, unknown>;
        return mapCityZone(fresh);
      });

      logAdminAudit(ctx.db, {
        adminId: req.authUser!.id,
        adminEmail: lookupAdminEmail(req.authUser!.id),
        action: 'city_zone_upserted',
        targetType: 'city_zone',
        targetId: saved.id,
        city: saved.city,
        details: {
          serviceRadiusKm: saved.serviceRadiusKm,
          isActive: saved.isActive,
          isLocked: saved.isLocked,
          lockExclusive: saved.lockExclusive,
          cityHeadName: saved.cityHeadName,
        },
        ipAddress: req.ip,
      });

      await ctx.cache.delPrefix('zones:');
      await ctx.cache.delPrefix('pricing:');
      await ctx.cache.delPrefix('admin:dashboard:');
      sendSuccess(res, saved, 200, `City zone ${saved.city} updated`);
    })
  );

  router.post(
    '/admin/zones/toggle',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const toggleSchema = z.object({
        zoneId: z.string().uuid().optional(),
        city: z.string().trim().min(2).max(80).optional(),
        isActive: z.boolean().optional(),
        isLocked: z.boolean().optional(),
        lockExclusive: z.boolean().optional(),
      });
      const body = parseSchema(toggleSchema, req.body);
      if (!body.zoneId && !body.city) {
        throw badRequest('Either zoneId or city is required', 'ZONE_IDENTIFIER_REQUIRED');
      }

      const existing = (body.zoneId
        ? ctx.db.prepare('SELECT * FROM city_zones WHERE id = ?').get(body.zoneId)
        : ctx.db
            .prepare('SELECT * FROM city_zones WHERE LOWER(city) = LOWER(?)')
            .get(body.city!)) as Record<string, unknown> | undefined;

      if (!existing) {
        throw notFound('City zone not found');
      }

      const now = nowIso();
      const nextActive =
        body.isActive !== undefined ? (body.isActive ? 1 : 0) : Number(existing.is_active);
      const nextLocked =
        body.isLocked !== undefined ? (body.isLocked ? 1 : 0) : Number(existing.is_locked);
      const nextExclusive =
        body.lockExclusive !== undefined
          ? body.lockExclusive
            ? 1
            : 0
          : Number(existing.lock_exclusive);

      const updated = withTransaction(ctx.db, () => {
        if (nextExclusive === 1) {
          ctx.db
            .prepare('UPDATE city_zones SET lock_exclusive = 0, updated_at = ? WHERE id != ?')
            .run(now, String(existing.id));
        }

        ctx.db
          .prepare(
            `UPDATE city_zones
             SET is_active = ?, is_locked = ?, lock_exclusive = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(nextActive, nextLocked, nextExclusive, now, String(existing.id));

        const fresh = ctx.db
          .prepare('SELECT * FROM city_zones WHERE id = ?')
          .get(String(existing.id)) as Record<string, unknown>;
        return mapCityZone(fresh);
      });

      logAdminAudit(ctx.db, {
        adminId: req.authUser!.id,
        adminEmail: lookupAdminEmail(req.authUser!.id),
        action: 'city_zone_toggled',
        targetType: 'city_zone',
        targetId: updated.id,
        city: updated.city,
        details: {
          isActive: updated.isActive,
          isLocked: updated.isLocked,
          lockExclusive: updated.lockExclusive,
        },
        ipAddress: req.ip,
      });

      await ctx.cache.delPrefix('zones:');
      await ctx.cache.delPrefix('pricing:');
      await ctx.cache.delPrefix('admin:dashboard:');
      sendSuccess(res, updated, 200, `City ${updated.city} settings updated`);
    })
  );

  return router;
}
