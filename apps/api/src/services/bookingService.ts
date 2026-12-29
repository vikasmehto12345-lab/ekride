import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  haversineKm,
  type BookingRecord,
  type BookingStatus,
  type CreateBookingPayload,
  type PaymentMethod,
  type TrackingEvent,
  type UserRole,
} from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso, roundMoney, withTransaction } from '../db';
import { badRequest, conflict, notFound, tooManyRequests } from '../errors';
import { hydrateBooking } from './mappers';
import { computeFare } from './pricingService';
import { enforceCityZoneRulesSync } from './zoneService';

function generateBookingCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return `EKR-${num}`;
}

export function generateFourDigitOtp(): string {
  return String(crypto.randomInt(1000, 10000));
}

export function ensureWallet(db: DatabaseSync, userId: string): {
  id: string;
  balance: number;
  locked_balance: number;
  currency: string;
  is_frozen: number;
} {
  let wallet = db
    .prepare('SELECT id, balance, locked_balance, currency, is_frozen FROM wallets WHERE user_id = ?')
    .get(userId) as
    | {
        id: string;
        balance: number;
        locked_balance: number;
        currency: string;
        is_frozen: number;
      }
    | undefined;

  if (!wallet) {
    const id = crypto.randomUUID();
    const now = nowIso();
    db.prepare(
      `INSERT INTO wallets (id, user_id, balance, locked_balance, currency, is_frozen, created_at, updated_at)
       VALUES (?, ?, 0, 0, 'INR', 0, ?, ?)`
    ).run(id, userId, now, now);
    wallet = { id, balance: 0, locked_balance: 0, currency: 'INR', is_frozen: 0 };
  }
  return wallet;
}

export function createBookingRecord(
  ctx: AppContext,
  customerId: string,
  payload: CreateBookingPayload
): BookingRecord {
  const now = nowIso();
  const helperCount = payload.serviceType === 'truck' ? payload.truck?.helperCount ?? 0 : 0;

  enforceCityZoneRulesSync(ctx.db, {
    city: payload.city,
    pickup: payload.pickup,
    drop: payload.drop,
  });

  const { pricing, truckVehicle, coupon, breakdown } = computeFare(ctx.db, {
    city: payload.city,
    serviceType: payload.serviceType,
    vehicleType: payload.vehicleType,
    pickup: payload.pickup,
    drop: payload.drop,
    helperCount,
    couponCode: payload.couponCode,
    scheduledAt: payload.scheduledAt,
    userId: customerId,
  });

  if (payload.serviceType === 'parcel' && !payload.parcel) {
    throw badRequest('parcel sub-payload is required when serviceType is parcel', 'PARCEL_DETAILS_REQUIRED');
  }
  if (payload.serviceType === 'truck' && !payload.truck) {
    throw badRequest('truck sub-payload is required when serviceType is truck', 'TRUCK_DETAILS_REQUIRED');
  }

  const bookingId = crypto.randomUUID();
  const bookingCode = generateBookingCode();
  const rideOtp = generateFourDigitOtp();

  return withTransaction(ctx.db, () => {
    let paymentStatus: 'pending' | 'paid' = 'pending';

    if (payload.paymentMethod === 'wallet') {
      const wallet = ensureWallet(ctx.db, customerId);
      if (wallet.is_frozen === 1) {
        throw badRequest('Wallet is frozen', 'WALLET_FROZEN');
      }
      if (wallet.balance < breakdown.totalFare) {
        throw badRequest(
          `Insufficient wallet balance (${wallet.balance} < ${breakdown.totalFare})`,
          'INSUFFICIENT_BALANCE'
        );
      }
      const after = roundMoney(wallet.balance - breakdown.totalFare);
      ctx.db
        .prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE id = ?')
        .run(after, now, wallet.id);

      const paymentId = crypto.randomUUID();
      ctx.db
        .prepare(
          `INSERT INTO bookings (
            id, booking_code, customer_id, captain_id, service_type, vehicle_type,
            status, city, pickup_address, pickup_lat, pickup_lng,
            drop_address, drop_lat, drop_lng, estimated_distance_km, estimated_duration_min,
            estimated_fare, discount_amount, tax_amount, final_fare, currency,
            coupon_id, payment_method, payment_status, ride_otp, ride_otp_attempts, scheduled_at, notes,
            created_at, updated_at
          ) VALUES (?, ?, ?, NULL, ?, ?, 'searching', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'paid', ?, 0, ?, ?, ?, ?)`
        )
        .run(
          bookingId,
          bookingCode,
          customerId,
          payload.serviceType,
          pricing.vehicleType,
          pricing.city,
          payload.pickup.address,
          payload.pickup.lat,
          payload.pickup.lng,
          payload.drop.address,
          payload.drop.lat,
          payload.drop.lng,
          breakdown.distanceKm,
          breakdown.durationMin,
          breakdown.totalFare,
          breakdown.discountAmount,
          breakdown.taxAmount,
          breakdown.currency,
          coupon?.id ?? null,
          payload.paymentMethod,
          rideOtp,
          payload.scheduledAt ?? null,
          payload.notes ?? null,
          now,
          now
        );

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
          bookingId,
          customerId,
          breakdown.totalFare,
          breakdown.currency,
          `wallet_order_${bookingCode}`,
          `wallet_pay_${crypto.randomUUID().slice(0, 8)}`,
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
          bookingId,
          paymentId,
          breakdown.totalFare,
          wallet.balance,
          after,
          bookingCode,
          `Booking payment for ${bookingCode}`,
          now
        );

      paymentStatus = 'paid';
    } else {
      ctx.db
        .prepare(
          `INSERT INTO bookings (
            id, booking_code, customer_id, captain_id, service_type, vehicle_type,
            status, city, pickup_address, pickup_lat, pickup_lng,
            drop_address, drop_lat, drop_lng, estimated_distance_km, estimated_duration_min,
            estimated_fare, discount_amount, tax_amount, final_fare, currency,
            coupon_id, payment_method, payment_status, ride_otp, ride_otp_attempts, scheduled_at, notes,
            created_at, updated_at
          ) VALUES (?, ?, ?, NULL, ?, ?, 'searching', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
        )
        .run(
          bookingId,
          bookingCode,
          customerId,
          payload.serviceType,
          pricing.vehicleType,
          pricing.city,
          payload.pickup.address,
          payload.pickup.lat,
          payload.pickup.lng,
          payload.drop.address,
          payload.drop.lat,
          payload.drop.lng,
          breakdown.distanceKm,
          breakdown.durationMin,
          breakdown.totalFare,
          breakdown.discountAmount,
          breakdown.taxAmount,
          breakdown.currency,
          coupon?.id ?? null,
          payload.paymentMethod as PaymentMethod,
          paymentStatus,
          rideOtp,
          payload.scheduledAt ?? null,
          payload.notes ?? null,
          now,
          now
        );
    }

    if (coupon && breakdown.discountAmount > 0) {
      ctx.db
        .prepare('UPDATE coupons SET used_count = used_count + 1, updated_at = ? WHERE id = ?')
        .run(now, coupon.id);
    }

    if (payload.serviceType === 'parcel' && payload.parcel) {
      ctx.db
        .prepare(
          `INSERT INTO parcel_details (
            id, booking_id, sender_name, sender_phone, recipient_name, recipient_phone,
            package_category, package_description, weight_kg, declared_value,
            is_fragile, requires_signature, pickup_otp, pickup_otp_attempts, delivery_otp, delivery_otp_attempts, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          bookingId,
          payload.parcel.senderName,
          payload.parcel.senderPhone,
          payload.parcel.recipientName,
          payload.parcel.recipientPhone,
          payload.parcel.packageCategory,
          payload.parcel.packageDescription ?? null,
          payload.parcel.weightKg,
          payload.parcel.declaredValue,
          payload.parcel.isFragile ? 1 : 0,
          payload.parcel.requiresSignature ? 1 : 0,
          generateFourDigitOtp(),
          generateFourDigitOtp(),
          now,
          now
        );
    }

    if (payload.serviceType === 'truck' && payload.truck) {
      ctx.db
        .prepare(
          `INSERT INTO truck_bookings (
            id, booking_id, truck_vehicle_id, vehicle_type, cargo_description,
            estimated_weight_kg, helper_count, helper_total_charge,
            pickup_floor, drop_floor, has_lift_pickup, has_lift_drop,
            loading_unloading_notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          bookingId,
          truckVehicle?.id ?? null,
          pricing.vehicleType,
          payload.truck.cargoDescription,
          payload.truck.estimatedWeightKg ?? null,
          payload.truck.helperCount,
          breakdown.helperCharge,
          payload.truck.pickupFloor,
          payload.truck.dropFloor,
          payload.truck.hasLiftPickup ? 1 : 0,
          payload.truck.hasLiftDrop ? 1 : 0,
          payload.truck.loadingUnloadingNotes ?? null,
          now,
          now
        );
    }

    const row = ctx.db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as Record<
      string,
      unknown
    >;
    return hydrateBooking(ctx.db, row, { viewerRole: 'customer' });
  });
}

const VALID_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  searching: ['assigned', 'cancelled'],
  assigned: ['arriving', 'picked_up', 'cancelled'],
  arriving: ['picked_up', 'cancelled'],
  picked_up: ['in_transit', 'completed', 'cancelled'],
  in_transit: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export function broadcastBookingSnapshot(ctx: AppContext, booking: BookingRecord): void {
  let lat = booking.pickupLat;
  let lng = booking.pickupLng;
  if (booking.captainId) {
    const cap = ctx.db
      .prepare('SELECT current_lat, current_lng FROM captains WHERE id = ?')
      .get(booking.captainId) as { current_lat: number | null; current_lng: number | null } | undefined;
    if (cap && cap.current_lat != null && cap.current_lng != null) {
      lat = cap.current_lat;
      lng = cap.current_lng;
    }
  }
  const target =
    booking.status === 'assigned' || booking.status === 'arriving'
      ? { lat: booking.pickupLat, lng: booking.pickupLng }
      : { lat: booking.dropLat, lng: booking.dropLng };
  const distanceRemainingKm = roundMoney(haversineKm({ lat, lng }, target) * 1.25);
  const etaMinutes =
    booking.status === 'completed' || booking.status === 'cancelled'
      ? 0
      : Math.max(1, Math.ceil((distanceRemainingKm / 24) * 60));

  const event: TrackingEvent = {
    bookingId: booking.id,
    captainId: booking.captainId ?? '',
    lat,
    lng,
    heading: null,
    speedKmh: null,
    etaMinutes,
    distanceRemainingKm,
    status: booking.status,
    timestamp: nowIso(),
  };
  ctx.trackingHub.broadcast(booking.id, event);
}

const MAX_RIDE_OTP_ATTEMPTS = 5;

export function transitionBookingStatus(
  ctx: AppContext,
  params: {
    bookingId: string;
    nextStatus: BookingStatus;
    actorRole: UserRole;
    otp?: string;
    actualDistanceKm?: number;
    actualDurationMin?: number;
    allowParcelDirect?: boolean;
  }
): BookingRecord {
  const now = nowIso();

  type Outcome =
    | { ok: true; booking: BookingRecord }
    | { ok: false; errorType: 'invalid_otp' | 'otp_locked' };

  const outcome = withTransaction<Outcome>(ctx.db, () => {
    const row = ctx.db.prepare('SELECT * FROM bookings WHERE id = ?').get(params.bookingId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      throw notFound('Booking not found');
    }

    if (
      String(row.service_type) === 'parcel' &&
      !params.allowParcelDirect &&
      (params.nextStatus === 'picked_up' || params.nextStatus === 'completed')
    ) {
      throw badRequest(
        'Parcel pickup and delivery must be verified through /parcel/pickup-otp and /parcel/delivery-otp',
        'USE_PARCEL_OTP_ENDPOINT'
      );
    }

    const currentStatus = row.status as BookingStatus;
    if (currentStatus === params.nextStatus) {
      return {
        ok: true,
        booking: hydrateBooking(ctx.db, row, { viewerRole: params.actorRole }),
      };
    }

    const allowed = VALID_TRANSITIONS[currentStatus] || [];
    if (!allowed.includes(params.nextStatus)) {
      throw conflict(
        `Invalid status transition from '${currentStatus}' to '${params.nextStatus}'`,
        'INVALID_STATUS_TRANSITION'
      );
    }

    if (params.nextStatus === 'picked_up') {
      const isCaptain = params.actorRole === 'captain';
      if (isCaptain && !params.otp) {
        throw badRequest('Ride OTP is required to confirm pickup', 'OTP_REQUIRED');
      }
      if (params.otp !== undefined) {
        const attempts = Number(row.ride_otp_attempts ?? 0);
        if (attempts >= MAX_RIDE_OTP_ATTEMPTS) {
          return { ok: false, errorType: 'otp_locked' };
        }
        const expected = row.ride_otp ? String(row.ride_otp) : null;
        if (expected && params.otp !== expected) {
          ctx.db
            .prepare(
              'UPDATE bookings SET ride_otp_attempts = ride_otp_attempts + 1, updated_at = ? WHERE id = ?'
            )
            .run(now, params.bookingId);
          return { ok: false, errorType: 'invalid_otp' };
        }
      }
    }

    const fields: string[] = ['status = ?', 'updated_at = ?'];
    const values: Array<string | number | null> = [params.nextStatus, now];

    if (params.nextStatus === 'arriving') {
      fields.push('arrived_at = COALESCE(arrived_at, ?)');
      values.push(now);
    } else if (params.nextStatus === 'picked_up') {
      fields.push('picked_up_at = COALESCE(picked_up_at, ?)');
      values.push(now);
    } else if (params.nextStatus === 'completed') {
      const finalFare =
        row.final_fare != null ? Number(row.final_fare) : Number(row.estimated_fare);
      const actualDist =
        params.actualDistanceKm ?? Number(row.estimated_distance_km);
      const actualDur =
        params.actualDurationMin ?? Number(row.estimated_duration_min);
      fields.push(
        'completed_at = ?',
        'final_fare = ?',
        'actual_distance_km = ?',
        'actual_duration_min = ?'
      );
      values.push(now, finalFare, actualDist, actualDur);

      if (row.captain_id) {
        const capId = String(row.captain_id);
        const isCashPayment = String(row.payment_method) === 'cash';
        if (isCashPayment) {
          ctx.db
            .prepare(
              `UPDATE captains
               SET is_available = 1,
                   total_trips = total_trips + 1,
                   cash_in_hand = ROUND(COALESCE(cash_in_hand, 0) + ?, 2),
                   is_online = CASE WHEN COALESCE(cash_in_hand, 0) + ? >= 1000 THEN 0 ELSE is_online END,
                   updated_at = ?
               WHERE id = ?`
            )
            .run(finalFare, finalFare, now, capId);
        } else {
          ctx.db
            .prepare(
              'UPDATE captains SET is_available = 1, total_trips = total_trips + 1, updated_at = ? WHERE id = ?'
            )
            .run(now, capId);
        }

        const capUser = ctx.db
          .prepare('SELECT user_id FROM captains WHERE id = ?')
          .get(capId) as { user_id: string } | undefined;

        if (capUser) {
          const pricingRow = ctx.db
            .prepare(
              `SELECT platform_commission_pct FROM city_pricing
               WHERE LOWER(city) = LOWER(?) AND service_type = ? AND vehicle_type = ? LIMIT 1`
            )
            .get(String(row.city), String(row.service_type), String(row.vehicle_type)) as
            | { platform_commission_pct: number }
            | undefined;

          const commissionPct = pricingRow?.platform_commission_pct ?? 15;
          const captainNet = roundMoney(finalFare * (1 - commissionPct / 100));

          const existingEarning = ctx.db
            .prepare(
              `SELECT id FROM wallet_transactions
               WHERE booking_id = ? AND category = 'trip_earning' LIMIT 1`
            )
            .get(params.bookingId);

          if (!existingEarning && captainNet > 0) {
            const capWallet = ensureWallet(ctx.db, capUser.user_id);
            const after = roundMoney(capWallet.balance + captainNet);
            ctx.db
              .prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE id = ?')
              .run(after, now, capWallet.id);
            ctx.db
              .prepare(
                `INSERT INTO wallet_transactions (
                  id, wallet_id, booking_id, tx_type, category, amount,
                  balance_before, balance_after, status, reference_id, description, created_at
                ) VALUES (?, ?, ?, 'credit', 'trip_earning', ?, ?, ?, 'completed', ?, ?, ?)`
              )
              .run(
                crypto.randomUUID(),
                capWallet.id,
                params.bookingId,
                captainNet,
                capWallet.balance,
                after,
                String(row.booking_code),
                `Trip earning for ${String(row.booking_code)}`,
                now
              );
          }
        }
      }
    }

    values.push(params.bookingId);
    ctx.db
      .prepare(`UPDATE bookings SET ${fields.join(', ')} WHERE id = ?`)
      .run(...values);

    const updatedRow = ctx.db.prepare('SELECT * FROM bookings WHERE id = ?').get(params.bookingId) as Record<
      string,
      unknown
    >;
    return {
      ok: true,
      booking: hydrateBooking(ctx.db, updatedRow, { viewerRole: params.actorRole }),
    };
  });

  if (!outcome.ok) {
    if (outcome.errorType === 'otp_locked') {
      throw tooManyRequests('Maximum ride OTP verification attempts exceeded for this booking');
    }
    throw badRequest('Invalid ride OTP', 'INVALID_OTP');
  }

  broadcastBookingSnapshot(ctx, outcome.booking);
  return outcome.booking;
}
