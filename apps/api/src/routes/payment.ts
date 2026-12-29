import crypto from 'node:crypto';
import { Router } from 'express';
import {
  createPaymentSchema,
  verifyPaymentSchema,
  withdrawWalletSchema,
  type PaymentMethod,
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
  serviceUnavailable,
} from '../errors';
import { createRequireAuth, safeTimingEqualHex } from '../middleware/auth';
import { ensureWallet } from '../services/bookingService';
import { mapPayment, mapWallet, mapWalletTransaction } from '../services/mappers';

export function createPaymentRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  const razorpayKeyId = process.env.RAZORPAY_KEY_ID?.trim() || 'rzp_test_UHwddT7n7f0BAl';

  router.post(
    '/payments/create',
    requireAuth(),
    asyncHandler(async (req, res) => {
      const body = parseSchema(createPaymentSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      const booking = ctx.db
        .prepare(
          `SELECT id, booking_code, customer_id, status, payment_status, estimated_fare, final_fare, currency
           FROM bookings WHERE id = ?`
        )
        .get(body.bookingId) as
        | {
            id: string;
            booking_code: string;
            customer_id: string;
            status: string;
            payment_status: string;
            estimated_fare: number;
            final_fare: number | null;
            currency: string;
          }
        | undefined;

      if (!booking) {
        throw notFound('Booking not found');
      }

      const isAdmin = user.role === 'admin' || user.role === 'super_admin';
      if (!isAdmin && booking.customer_id !== user.id) {
        throw forbidden('Cannot create payment for another user booking');
      }

      if (booking.status === 'cancelled') {
        throw conflict('Cannot initiate payment for a cancelled booking', 'BOOKING_CANCELLED');
      }

      if (booking.payment_status === 'paid') {
        throw conflict('Booking is already paid', 'ALREADY_PAID');
      }

      const authoritativeAmount = roundMoney(
        booking.final_fare != null ? Number(booking.final_fare) : Number(booking.estimated_fare)
      );
      const submittedAmount = roundMoney(body.amount);
      if (submittedAmount !== authoritativeAmount) {
        throw badRequest(
          `Payment amount (${submittedAmount}) does not match authoritative booking fare (${authoritativeAmount})`,
          'AMOUNT_MISMATCH'
        );
      }

      if (body.currency.trim().toUpperCase() !== String(booking.currency).toUpperCase()) {
        throw badRequest(
          `Payment currency (${body.currency}) does not match booking currency (${booking.currency})`,
          'CURRENCY_MISMATCH'
        );
      }

      const method: PaymentMethod = body.method;
      const isCash = method === 'cash';
      const amountPaise = Math.round(authoritativeAmount * 100);
      let realRazorpayOrderId: string | null = null;

      if (
        !isCash &&
        method !== 'wallet' &&
        razorpayKeyId &&
        ctx.config.razorpayKeySecret &&
        !ctx.config.razorpayKeySecret.toLowerCase().startsWith('replace-with')
      ) {
        try {
          const authHeader = Buffer.from(
            `${razorpayKeyId}:${ctx.config.razorpayKeySecret}`
          ).toString('base64');
          const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
            method: 'POST',
            headers: {
              Authorization: `Basic ${authHeader}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              amount: amountPaise,
              currency: String(booking.currency).toUpperCase(),
              receipt: booking.booking_code,
              notes: { bookingId: booking.id, method },
            }),
          });
          if (rzpRes.ok) {
            const rzpJson = (await rzpRes.json()) as { id?: string };
            if (rzpJson.id) realRazorpayOrderId = rzpJson.id;
          }
        } catch {
          // Fall back to deterministic order ID if Razorpay API unreachable
        }
      }

      const payment = withTransaction(ctx.db, () => {
        const existingActive = ctx.db
          .prepare(
            `SELECT id, status FROM payments
             WHERE booking_id = ? AND status IN ('pending', 'authorized', 'paid')
             LIMIT 1`
          )
          .get(body.bookingId) as { id: string; status: string } | undefined;

        if (existingActive) {
          throw conflict(
            `An active or paid payment (${existingActive.status}) already exists for this booking`,
            'PAYMENT_ALREADY_EXISTS'
          );
        }

        const paymentId = crypto.randomUUID();

        if (method === 'wallet') {
          const wallet = ensureWallet(ctx.db, booking.customer_id);
          if (wallet.is_frozen === 1) {
            throw badRequest('Wallet is frozen', 'WALLET_FROZEN');
          }
          if (wallet.balance < authoritativeAmount) {
            throw badRequest('Insufficient wallet balance', 'INSUFFICIENT_BALANCE');
          }

          const after = roundMoney(wallet.balance - authoritativeAmount);
          ctx.db
            .prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE id = ?')
            .run(after, now, wallet.id);

          const gatewayOrderId = `wallet_order_${paymentId.slice(0, 8)}`;
          const gatewayPaymentId = `wallet_pay_${paymentId.slice(0, 8)}`;

          ctx.db
            .prepare(
              `INSERT INTO payments (
                id, booking_id, user_id, amount, currency, method, status,
                gateway_provider, gateway_order_id, gateway_payment_id,
                refund_amount, metadata, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 'wallet', 'paid', 'wallet', ?, ?, 0, '{}', ?, ?)`
            )
            .run(
              paymentId,
              body.bookingId,
              booking.customer_id,
              authoritativeAmount,
              booking.currency,
              gatewayOrderId,
              gatewayPaymentId,
              now,
              now
            );

          ctx.db
            .prepare(
              `INSERT INTO wallet_transactions (
                id, wallet_id, booking_id, payment_id, tx_type, category,
                amount, balance_before, balance_after, status, reference_id, description, created_at
              ) VALUES (?, ?, ?, ?, 'debit', 'trip_payment', ?, ?, ?, 'completed', ?, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              wallet.id,
              body.bookingId,
              paymentId,
              authoritativeAmount,
              wallet.balance,
              after,
              gatewayPaymentId,
              'Booking wallet payment',
              now
            );

          ctx.db
            .prepare(
              `UPDATE bookings SET payment_status = 'paid', payment_method = 'wallet', updated_at = ? WHERE id = ?`
            )
            .run(now, body.bookingId);
        } else {
          const gatewayProvider = isCash ? 'cash' : 'razorpay';
          const gatewayOrderId = isCash
            ? `cash_${paymentId.slice(0, 10)}`
            : realRazorpayOrderId || `order_${crypto.randomBytes(6).toString('hex')}`;

          ctx.db
            .prepare(
              `INSERT INTO payments (
                id, booking_id, user_id, amount, currency, method, status,
                gateway_provider, gateway_order_id, refund_amount, metadata, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, 0, '{}', ?, ?)`
            )
            .run(
              paymentId,
              body.bookingId,
              booking.customer_id,
              authoritativeAmount,
              booking.currency,
              method,
              gatewayProvider,
              gatewayOrderId,
              now,
              now
            );
        }

        const row = ctx.db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as Record<
          string,
          unknown
        >;
        const mapped = mapPayment(row);
        const merchantVpa = process.env.EKRIDE_UPI_VPA?.trim() || 'ekride@razorpay';
        const upiIntentUrl = isCash
          ? undefined
          : `upi://pay?pa=${encodeURIComponent(merchantVpa)}&pn=Ekride&am=${authoritativeAmount.toFixed(
              2
            )}&cu=${String(booking.currency).toUpperCase()}&tn=${encodeURIComponent(
              `Ekride ${booking.booking_code}`
            )}&tr=${encodeURIComponent(mapped.gatewayOrderId || paymentId)}`;

        return {
          ...mapped,
          razorpayKeyId: isCash ? undefined : razorpayKeyId,
          amountPaise,
          upiIntentUrl,
        };
      });

      sendSuccess(res, payment, 201, 'Payment initiated');
    })
  );

  router.post(
    '/payments/verify',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(verifyPaymentSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      const hasRealSecret =
        Boolean(ctx.config.razorpayKeySecret) &&
        !ctx.config.razorpayKeySecret.toLowerCase().startsWith('replace-with');

      if (ctx.config.isStrictNonDev && (ctx.config.paymentGateway === 'mock' || !hasRealSecret)) {
        throw serviceUnavailable(
          'Payment gateway verification is not configured for non-development environment',
          'PAYMENT_GATEWAY_MISCONFIGURED'
        );
      }

      const verified = withTransaction(ctx.db, () => {
        const row = ctx.db
          .prepare('SELECT * FROM payments WHERE id = ?')
          .get(body.paymentId) as Record<string, unknown> | undefined;

        if (!row) {
          throw notFound('Payment not found');
        }

        const isAdmin = user.role === 'admin' || user.role === 'super_admin';
        if (!isAdmin && String(row.user_id) !== user.id) {
          throw forbidden('Not authorized to verify this payment');
        }

        if (String(row.method) === 'cash') {
          throw badRequest('Cash payments cannot be verified via gateway endpoint', 'INVALID_PAYMENT_METHOD');
        }

        if (String(row.status) === 'paid') {
          return mapPayment(row);
        }

        if (!row.gateway_order_id || String(row.gateway_order_id) !== body.gatewayOrderId) {
          throw badRequest('Gateway order ID mismatch', 'GATEWAY_ORDER_MISMATCH');
        }

        const hmacSecret =
          ctx.config.isStrictNonDev ||
          (ctx.config.paymentGateway !== 'mock' && hasRealSecret)
            ? ctx.config.razorpayKeySecret
            : 'ekride-mock-dev-secret';

        const expectedSig = crypto
          .createHmac('sha256', hmacSecret)
          .update(`${body.gatewayOrderId}|${body.gatewayPaymentId}`)
          .digest('hex');

        if (!safeTimingEqualHex(expectedSig, body.gatewaySignature)) {
          throw badRequest('Invalid payment gateway signature', 'INVALID_SIGNATURE');
        }

        ctx.db
          .prepare(
            `UPDATE payments
             SET status = 'paid', gateway_order_id = ?, gateway_payment_id = ?,
                 gateway_signature = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            body.gatewayOrderId,
            body.gatewayPaymentId,
            body.gatewaySignature,
            now,
            body.paymentId
          );

        if (row.booking_id) {
          const bookingId = String(row.booking_id);
          ctx.db
            .prepare(
              `UPDATE bookings SET payment_status = 'paid', payment_method = ?, updated_at = ? WHERE id = ?`
            )
            .run(String(row.method), now, bookingId);

          // Auto-settle Captain's commission-deducted share if booking has a captain and hasn't settled yet
          const bRow = ctx.db
            .prepare(
              'SELECT captain_id, booking_code, city, service_type, vehicle_type FROM bookings WHERE id = ?'
            )
            .get(bookingId) as
            | {
                captain_id: string | null;
                booking_code: string;
                city: string;
                service_type: string;
                vehicle_type: string;
              }
            | undefined;

          if (bRow?.captain_id) {
            const capUser = ctx.db
              .prepare('SELECT user_id FROM captains WHERE id = ?')
              .get(bRow.captain_id) as { user_id: string } | undefined;
            if (capUser) {
              const existingEarning = ctx.db
                .prepare(
                  `SELECT id FROM wallet_transactions WHERE booking_id = ? AND category = 'trip_earning' LIMIT 1`
                )
                .get(bookingId);
              if (!existingEarning) {
                const pricingRow = ctx.db
                  .prepare(
                    `SELECT platform_commission_pct FROM city_pricing
                     WHERE LOWER(city) = LOWER(?) AND service_type = ? AND vehicle_type = ? LIMIT 1`
                  )
                  .get(bRow.city, bRow.service_type, bRow.vehicle_type) as
                  | { platform_commission_pct: number }
                  | undefined;
                const commissionPct = pricingRow?.platform_commission_pct ?? 15;
                const captainNet = roundMoney(Number(row.amount) * (1 - commissionPct / 100));
                if (captainNet > 0) {
                  const capWallet = ensureWallet(ctx.db, capUser.user_id);
                  const after = roundMoney(capWallet.balance + captainNet);
                  ctx.db
                    .prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE id = ?')
                    .run(after, now, capWallet.id);
                  ctx.db
                    .prepare(
                      `INSERT INTO wallet_transactions (
                        id, wallet_id, booking_id, payment_id, tx_type, category, amount,
                        balance_before, balance_after, status, reference_id, description, created_at
                      ) VALUES (?, ?, ?, ?, 'credit', 'trip_earning', ?, ?, ?, 'completed', ?, ?, ?)`
                    )
                    .run(
                      crypto.randomUUID(),
                      capWallet.id,
                      bookingId,
                      body.paymentId,
                      captainNet,
                      capWallet.balance,
                      after,
                      bRow.booking_code,
                      `Auto-settled online trip payout (${100 - commissionPct}% after ${commissionPct}% fee)`,
                      now
                    );
                }
              }
            }
          }
        }

        const updatedRow = ctx.db
          .prepare('SELECT * FROM payments WHERE id = ?')
          .get(body.paymentId) as Record<string, unknown>;
        return mapPayment(updatedRow);
      });

      sendSuccess(res, verified, 200, 'Payment verified & settled');
    })
  );

  router.get(
    '/wallet/balance',
    requireAuth(),
    asyncHandler((req, res) => {
      const userId = req.authUser!.id;
      ensureWallet(ctx.db, userId);

      const walletRow = ctx.db
        .prepare('SELECT * FROM wallets WHERE user_id = ?')
        .get(userId) as Record<string, unknown>;

      const txRows = ctx.db
        .prepare(
          `SELECT * FROM wallet_transactions
           WHERE wallet_id = ?
           ORDER BY created_at DESC
           LIMIT 25`
        )
        .all(String(walletRow.id)) as Record<string, unknown>[];

      sendSuccess(res, {
        wallet: mapWallet(walletRow),
        transactions: txRows.map(mapWalletTransaction),
      });
    })
  );

  router.post(
    '/wallet/withdraw',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const body = parseSchema(withdrawWalletSchema, req.body);
      const userId = req.authUser!.id;
      const now = nowIso();

      const result = withTransaction(ctx.db, () => {
        const wallet = ensureWallet(ctx.db, userId);
        if (wallet.is_frozen === 1) {
          throw badRequest('Wallet is currently frozen', 'WALLET_FROZEN');
        }
        if (wallet.balance < body.amount) {
          throw badRequest(
            `Insufficient wallet balance (${wallet.balance} < ${body.amount})`,
            'INSUFFICIENT_BALANCE'
          );
        }

        const before = roundMoney(wallet.balance);
        const after = roundMoney(before - body.amount);
        const txId = crypto.randomUUID();
        const refId = `WDR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        const desc =
          body.payoutMethod === 'upi'
            ? `Withdrawal to UPI (${body.upiId})`
            : `Withdrawal to Bank (${body.bankAccount?.bankName || body.bankAccount?.ifscCode})`;

        ctx.db
          .prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE id = ?')
          .run(after, now, wallet.id);

        ctx.db
          .prepare(
            `INSERT INTO wallet_transactions (
              id, wallet_id, tx_type, category, amount,
              balance_before, balance_after, status, reference_id, description, metadata, created_at
            ) VALUES (?, ?, 'debit', 'withdrawal', ?, ?, ?, 'pending', ?, ?, ?, ?)`
          )
          .run(
            txId,
            wallet.id,
            body.amount,
            before,
            after,
            refId,
            desc,
            JSON.stringify({ payoutMethod: body.payoutMethod }),
            now
          );

        const walletRow = ctx.db
          .prepare('SELECT * FROM wallets WHERE id = ?')
          .get(wallet.id) as Record<string, unknown>;
        const txRow = ctx.db
          .prepare('SELECT * FROM wallet_transactions WHERE id = ?')
          .get(txId) as Record<string, unknown>;

        return {
          wallet: mapWallet(walletRow),
          transaction: mapWalletTransaction(txRow),
        };
      });

      sendSuccess(res, result, 200, 'Withdrawal initiated');
    })
  );

  return router;
}
