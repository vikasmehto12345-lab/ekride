import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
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

  const razorpayKeyId = process.env.RAZORPAY_KEY_ID?.trim() || '';

  function signCheckoutToken(paymentId: string, expMs: number): string {
    const payload = `${paymentId}:${expMs}`;
    const sig = crypto
      .createHmac('sha256', ctx.config.jwtAccessSecret)
      .update(payload)
      .digest('hex');
    return `${expMs}.${sig}`;
  }

  function verifyCheckoutToken(paymentId: string, rawToken: string): boolean {
    const parts = rawToken.split('.');
    if (parts.length !== 2) return false;
    const expMs = Number(parts[0]);
    if (!Number.isFinite(expMs) || expMs < Date.now()) return false;
    const expectedSig = crypto
      .createHmac('sha256', ctx.config.jwtAccessSecret)
      .update(`${paymentId}:${expMs}`)
      .digest('hex');
    return safeTimingEqualHex(expectedSig, parts[1]);
  }

  function buildCheckoutUrls(
    req: import('express').Request,
    paymentId: string,
    gatewayOrderId: string | null,
    amount: number,
    currency: string,
    bookingCode: string,
    method: PaymentMethod
  ): { checkoutUrl?: string; upiIntentUrl?: string } {
    if (method === 'cash' || method === 'wallet') return {};
    const host = req.get('host');
    const proto =
      req.headers['x-forwarded-proto']?.toString().split(',')[0].trim() || req.protocol || 'https';
    const token = signCheckoutToken(paymentId, Date.now() + 15 * 60_000);
    const checkoutUrl = host
      ? `${proto}://${host}/payments/checkout/${paymentId}?token=${encodeURIComponent(token)}`
      : undefined;
    const merchantVpa = process.env.EKRIDE_UPI_VPA?.trim() || 'ekride@razorpay';
    const upiIntentUrl = `upi://pay?pa=${encodeURIComponent(merchantVpa)}&pn=Ekride&am=${amount.toFixed(
      2
    )}&cu=${currency.toUpperCase()}&tn=${encodeURIComponent(
      `Ekride ${bookingCode}`
    )}&tr=${encodeURIComponent(gatewayOrderId || paymentId)}`;
    return { checkoutUrl, upiIntentUrl };
  }

  function finalizeAndSettlePayment(
    paymentId: string,
    gatewayOrderId: string,
    gatewayPaymentId: string,
    gatewaySignature: string,
    now: string
  ) {
    return withTransaction(ctx.db, () => {
      const row = ctx.db
        .prepare('SELECT * FROM payments WHERE id = ?')
        .get(paymentId) as Record<string, unknown> | undefined;
      if (!row) {
        throw notFound('Payment not found');
      }
      if (String(row.status) === 'paid') {
        return mapPayment(row);
      }

      ctx.db
        .prepare(
          `UPDATE payments
           SET status = 'paid', gateway_order_id = ?, gateway_payment_id = ?,
               gateway_signature = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(gatewayOrderId, gatewayPaymentId, gatewaySignature, now, paymentId);

      if (row.booking_id) {
        const bookingId = String(row.booking_id);
        ctx.db
          .prepare(
            `UPDATE bookings SET payment_status = 'paid', payment_method = ?, updated_at = ? WHERE id = ?`
          )
          .run(String(row.method), now, bookingId);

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
                    paymentId,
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
        .get(paymentId) as Record<string, unknown>;
      return mapPayment(updatedRow);
    });
  }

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
          // Fall back if Razorpay API unreachable
        }
      }

      const payment = withTransaction(ctx.db, () => {
        const existingActive = ctx.db
          .prepare(
            `SELECT * FROM payments
             WHERE booking_id = ? AND status IN ('pending', 'authorized', 'paid')
             LIMIT 1`
          )
          .get(body.bookingId) as Record<string, unknown> | undefined;

        if (existingActive) {
          const st = String(existingActive.status);
          if (st !== 'pending' || String(existingActive.method) === method) {
            throw conflict(
              `An active or paid payment (${st}) already exists for this booking`,
              'PAYMENT_ALREADY_EXISTS'
            );
          }

          if (method !== 'wallet') {
            const nextOrderId =
              String(existingActive.gateway_order_id || '').startsWith('order_') &&
              !isCash &&
              realRazorpayOrderId
                ? realRazorpayOrderId
                : existingActive.gateway_order_id
                  ? String(existingActive.gateway_order_id)
                  : realRazorpayOrderId || `order_${crypto.randomBytes(6).toString('hex')}`;
            ctx.db
              .prepare(
                `UPDATE payments SET method = ?, gateway_provider = ?, gateway_order_id = ?, updated_at = ? WHERE id = ?`
              )
              .run(method, isCash ? 'cash' : 'razorpay', nextOrderId, now, String(existingActive.id));

            const freshRow = ctx.db
              .prepare('SELECT * FROM payments WHERE id = ?')
              .get(String(existingActive.id)) as Record<string, unknown>;
            const mapped = mapPayment(freshRow);
            const urls = buildCheckoutUrls(
              req,
              mapped.id,
              mapped.gatewayOrderId,
              authoritativeAmount,
              String(booking.currency),
              booking.booking_code,
              method
            );
            return { ...mapped, amountPaise, ...urls };
          }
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
        const urls = buildCheckoutUrls(
          req,
          mapped.id,
          mapped.gatewayOrderId,
          authoritativeAmount,
          String(booking.currency),
          booking.booking_code,
          method
        );

        return {
          ...mapped,
          amountPaise,
          ...urls,
        };
      });

      sendSuccess(res, payment, 201, 'Payment initiated');
    })
  );

  router.get(
    '/payments/booking/:bookingId',
    requireAuth(),
    asyncHandler((req, res) => {
      const bookingId = parseSchema(z.string().uuid(), req.params.bookingId);
      const user = req.authUser!;

      const booking = ctx.db
        .prepare('SELECT id, booking_code, customer_id, currency FROM bookings WHERE id = ?')
        .get(bookingId) as
        | { id: string; booking_code: string; customer_id: string; currency: string }
        | undefined;
      if (!booking) {
        throw notFound('Booking not found');
      }
      const isAdmin = user.role === 'admin' || user.role === 'super_admin';
      if (!isAdmin && booking.customer_id !== user.id) {
        throw forbidden('Not authorized to view payment for this booking');
      }

      const row = ctx.db
        .prepare('SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(bookingId) as Record<string, unknown> | undefined;

      if (!row) {
        sendSuccess(res, null);
        return;
      }

      const mapped = mapPayment(row);
      const urls =
        mapped.status === 'pending'
          ? buildCheckoutUrls(
              req,
              mapped.id,
              mapped.gatewayOrderId,
              mapped.amount,
              mapped.currency,
              booking.booking_code,
              mapped.method
            )
          : {};
      sendSuccess(res, { ...mapped, ...urls });
    })
  );

  router.get(
    '/payments/checkout/:paymentId',
    asyncHandler((req, res) => {
      const paymentId = parseSchema(z.string().uuid(), req.params.paymentId);
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      if (!verifyCheckoutToken(paymentId, token)) {
        res.status(401).send('Checkout session expired. Return to Ekride app and tap Pay again.');
        return;
      }

      const row = ctx.db
        .prepare(
          `SELECT p.*, b.booking_code FROM payments p
           LEFT JOIN bookings b ON b.id = p.booking_id
           WHERE p.id = ? LIMIT 1`
        )
        .get(paymentId) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).send('Payment not found');
        return;
      }

      if (!razorpayKeyId) {
        res.status(503).send('Razorpay gateway is not configured on the server.');
        return;
      }

      const amountPaise = Math.round(Number(row.amount) * 100);
      const orderId = row.gateway_order_id ? String(row.gateway_order_id) : '';
      const bookingCode = row.booking_code ? String(row.booking_code) : paymentId.slice(0, 8);
      const currency = String(row.currency || 'INR');
      const completePath = `/payments/checkout/${paymentId}/complete?token=${encodeURIComponent(token)}`;

      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self' https://checkout.razorpay.com https://api.razorpay.com; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; frame-src https://api.razorpay.com https://checkout.razorpay.com; connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com;"
      );
      res.type('html').send(`<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Ekride Checkout</title>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
</head>
<body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f8fafc;">
  <div style="text-align:center;padding:24px;max-width:340px;">
    <h2 style="margin-bottom:8px;color:#0f172a;">Ekride Secure Checkout</h2>
    <p id="status" style="color:#64748b;font-size:14px;">Amount: ${currency} ${Number(row.amount).toFixed(2)}</p>
    <button onclick="openRzp()" style="margin-top:12px;background:#059669;color:#fff;border:none;padding:12px 22px;border-radius:10px;font-weight:700;font-size:15px;">Open Razorpay / UPI</button>
  </div>
  <script>
    function notifyRN(payload) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    }
    function openRzp() {
      var orderId = ${JSON.stringify(orderId.startsWith('order_') ? orderId : '')};
      var options = {
        key: ${JSON.stringify(razorpayKeyId)},
        amount: ${amountPaise},
        currency: ${JSON.stringify(currency)},
        name: "Ekride",
        description: ${JSON.stringify(`Booking #${bookingCode}`)},
        theme: { color: "#059669" },
        handler: async function (response) {
          document.getElementById('status').innerText = 'Verifying payment...';
          try {
            var res = await fetch(${JSON.stringify(completePath)}, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                gatewayOrderId: response.razorpay_order_id || orderId,
                gatewayPaymentId: response.razorpay_payment_id,
                gatewaySignature: response.razorpay_signature
              })
            });
            var data = await res.json();
            if (res.ok && data.success) {
              document.getElementById('status').innerText = 'Payment verified & settled!';
              notifyRN({ type: 'razorpay_paid' });
            } else {
              notifyRN({ type: 'razorpay_error', description: (data && data.message) || 'Verification failed' });
            }
          } catch (e) {
            notifyRN({ type: 'razorpay_error', description: 'Network error verifying payment' });
          }
        },
        modal: {
          ondismiss: function () {
            notifyRN({ type: 'razorpay_dismiss' });
          }
        }
      };
      if (orderId && orderId.length > 14) {
        options.order_id = orderId;
      }
      var rzp = new Razorpay(options);
      rzp.on('payment.failed', function (resp) {
        notifyRN({ type: 'razorpay_error', description: (resp && resp.error && resp.error.description) || 'Payment failed' });
      });
      rzp.open();
    }
    window.onload = function() { setTimeout(openRzp, 250); };
  </script>
</body>
</html>`);
    })
  );

  router.post(
    '/payments/checkout/:paymentId/complete',
    asyncHandler((req, res) => {
      const paymentId = parseSchema(z.string().uuid(), req.params.paymentId);
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      if (!verifyCheckoutToken(paymentId, token)) {
        throw forbidden('Checkout session expired');
      }

      const completeSchema = z.object({
        gatewayOrderId: z.string().trim().min(3),
        gatewayPaymentId: z.string().trim().min(3),
        gatewaySignature: z.string().trim().min(6),
      });
      const body = parseSchema(completeSchema, req.body);

      const row = ctx.db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw notFound('Payment not found');
      if (!row.gateway_order_id || String(row.gateway_order_id) !== body.gatewayOrderId) {
        throw badRequest('Gateway order ID mismatch', 'GATEWAY_ORDER_MISMATCH');
      }

      const hasRealSecret =
        Boolean(ctx.config.razorpayKeySecret) &&
        !ctx.config.razorpayKeySecret.toLowerCase().startsWith('replace-with');
      if (ctx.config.isStrictNonDev && !hasRealSecret) {
        throw serviceUnavailable(
          'Razorpay Key Secret not configured',
          'PAYMENT_GATEWAY_MISCONFIGURED'
        );
      }

      const hmacSecret = hasRealSecret ? ctx.config.razorpayKeySecret : 'ekride-mock-dev-secret';
      const expectedSig = crypto
        .createHmac('sha256', hmacSecret)
        .update(`${body.gatewayOrderId}|${body.gatewayPaymentId}`)
        .digest('hex');

      if (!safeTimingEqualHex(expectedSig, body.gatewaySignature)) {
        throw badRequest('Invalid Razorpay signature', 'INVALID_SIGNATURE');
      }

      const verified = finalizeAndSettlePayment(
        paymentId,
        body.gatewayOrderId,
        body.gatewayPaymentId,
        body.gatewaySignature,
        nowIso()
      );
      sendSuccess(res, verified, 200, 'Payment verified & settled');
    })
  );

  router.post(
    '/payments/webhook/razorpay',
    asyncHandler((req, res) => {
      const signature = req.headers['x-razorpay-signature'];
      const webhookSecret =
        process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || ctx.config.razorpayKeySecret;

      if (!webhookSecret || webhookSecret.toLowerCase().startsWith('replace-with')) {
        throw serviceUnavailable('Webhook secret not configured', 'WEBHOOK_NOT_CONFIGURED');
      }
      if (typeof signature !== 'string' || !signature) {
        throw badRequest('Missing X-Razorpay-Signature header', 'MISSING_WEBHOOK_SIGNATURE');
      }

      const rawBody =
        (req as import('express').Request & { rawBody?: Buffer }).rawBody ??
        Buffer.from(JSON.stringify(req.body ?? {}));

      const expectedSig = crypto
        .createHmac('sha256', webhookSecret)
        .update(rawBody)
        .digest('hex');
      if (!safeTimingEqualHex(expectedSig, signature)) {
        throw badRequest('Invalid webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
      }

      const event = req.body as {
        event?: string;
        payload?: {
          payment?: { entity?: { id?: string; order_id?: string } };
        };
      };

      const orderId = event.payload?.payment?.entity?.order_id;
      const rzpPayId = event.payload?.payment?.entity?.id;
      if (orderId && rzpPayId && (event.event === 'payment.captured' || event.event === 'order.paid')) {
        const row = ctx.db
          .prepare('SELECT id FROM payments WHERE gateway_order_id = ? LIMIT 1')
          .get(orderId) as { id: string } | undefined;
        if (row) {
          finalizeAndSettlePayment(row.id, orderId, rzpPayId, signature, nowIso());
        }
      }

      sendSuccess(res, { received: true }, 200, 'Webhook processed');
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
        sendSuccess(res, mapPayment(row), 200, 'Payment verified & settled');
        return;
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

      const verified = finalizeAndSettlePayment(
        body.paymentId,
        body.gatewayOrderId,
        body.gatewayPaymentId,
        body.gatewaySignature,
        now
      );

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
