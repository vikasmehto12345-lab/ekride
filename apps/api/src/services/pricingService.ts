import type { DatabaseSync } from 'node:sqlite';
import {
  calculateFareEstimate,
  type CityPricing,
  type CouponRecord,
  type FareEstimateBreakdown,
  type GeoPoint,
  type ServiceType,
  type TruckVehicle,
  type VehicleType,
} from '@ekride/shared';
import { badRequest, notFound } from '../errors';
import { mapCityPricing, mapCoupon, mapTruckVehicle } from './mappers';

const DEFAULT_VEHICLE_BY_SERVICE: Record<ServiceType, VehicleType> = {
  bike: 'bike_standard',
  auto: 'auto_standard',
  cab: 'cab_mini',
  parcel: 'parcel_2w',
  truck: 'truck_tata_ace',
};

export function resolveDefaultVehicleType(
  serviceType: ServiceType,
  vehicleType?: VehicleType
): VehicleType {
  return vehicleType ?? DEFAULT_VEHICLE_BY_SERVICE[serviceType];
}

export function findCityPricing(
  db: DatabaseSync,
  city: string,
  serviceType: ServiceType,
  vehicleType?: VehicleType
): CityPricing {
  const targetVehicle = resolveDefaultVehicleType(serviceType, vehicleType);
  const exactRow = db
    .prepare(
      `SELECT * FROM city_pricing
       WHERE LOWER(city) = LOWER(?) AND service_type = ? AND vehicle_type = ? AND is_active = 1
       LIMIT 1`
    )
    .get(city.trim(), serviceType, targetVehicle) as Record<string, unknown> | undefined;

  if (exactRow) {
    return mapCityPricing(exactRow);
  }

  // Fallback to Pan-India default rate card (e.g., Bengaluru base pricing) so every city/town works automatically
  const fallbackRow = db
    .prepare(
      `SELECT * FROM city_pricing
       WHERE service_type = ? AND vehicle_type = ? AND is_active = 1
       ORDER BY CASE WHEN LOWER(city) = 'bengaluru' THEN 0 ELSE 1 END, created_at ASC
       LIMIT 1`
    )
    .get(serviceType, targetVehicle) as Record<string, unknown> | undefined;

  if (!fallbackRow) {
    throw notFound(
      `No active pricing configured for ${city} (${serviceType}/${targetVehicle})`,
      'PRICING_NOT_FOUND'
    );
  }

  return mapCityPricing(fallbackRow);
}

export function findTruckVehicle(db: DatabaseSync, vehicleType: VehicleType): TruckVehicle | null {
  const row = db
    .prepare('SELECT * FROM truck_vehicles WHERE vehicle_type = ? AND is_active = 1 LIMIT 1')
    .get(vehicleType) as Record<string, unknown> | undefined;
  return row ? mapTruckVehicle(row) : null;
}

export function validateCouponForBooking(
  db: DatabaseSync,
  opts: {
    code: string;
    city: string;
    serviceType: ServiceType;
    userId?: string;
  }
): CouponRecord {
  const row = db
    .prepare('SELECT * FROM coupons WHERE UPPER(code) = UPPER(?) LIMIT 1')
    .get(opts.code.trim()) as Record<string, unknown> | undefined;

  if (!row) {
    throw badRequest(`Coupon '${opts.code}' does not exist`, 'INVALID_COUPON');
  }

  const coupon = mapCoupon(row);
  if (!coupon.isActive) {
    throw badRequest(`Coupon '${coupon.code}' is no longer active`, 'INVALID_COUPON');
  }

  const nowMs = Date.now();
  if (Date.parse(coupon.validFrom) > nowMs || Date.parse(coupon.validUntil) < nowMs) {
    throw badRequest(`Coupon '${coupon.code}' is expired or not yet active`, 'COUPON_EXPIRED');
  }

  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    throw badRequest(`Coupon '${coupon.code}' usage limit reached`, 'COUPON_EXHAUSTED');
  }

  if (coupon.city && coupon.city.toLowerCase() !== opts.city.trim().toLowerCase()) {
    throw badRequest(
      `Coupon '${coupon.code}' is only valid in ${coupon.city}`,
      'COUPON_CITY_MISMATCH'
    );
  }

  if (
    coupon.serviceTypes &&
    coupon.serviceTypes.length > 0 &&
    !coupon.serviceTypes.includes(opts.serviceType)
  ) {
    throw badRequest(
      `Coupon '${coupon.code}' is not applicable for ${opts.serviceType}`,
      'COUPON_SERVICE_MISMATCH'
    );
  }

  if (opts.userId) {
    const userUsage = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM bookings
         WHERE customer_id = ? AND coupon_id = ? AND status != 'cancelled'`
      )
      .get(opts.userId, coupon.id) as { cnt: number };
    if (userUsage.cnt >= coupon.perUserLimit) {
      throw badRequest(
        `Per-user limit reached for coupon '${coupon.code}'`,
        'COUPON_USER_LIMIT'
      );
    }
  }

  return coupon;
}

export function computeFare(
  db: DatabaseSync,
  params: {
    city: string;
    serviceType: ServiceType;
    vehicleType?: VehicleType;
    pickup: GeoPoint;
    drop: GeoPoint;
    distanceKm?: number;
    durationMin?: number;
    helperCount?: number;
    couponCode?: string;
    scheduledAt?: string;
    userId?: string;
  }
): {
  pricing: CityPricing;
  truckVehicle: TruckVehicle | null;
  coupon: CouponRecord | null;
  breakdown: FareEstimateBreakdown;
} {
  const pricing = findCityPricing(db, params.city, params.serviceType, params.vehicleType);
  const truckVehicle =
    params.serviceType === 'truck' ? findTruckVehicle(db, pricing.vehicleType) : null;

  const helperCount = params.helperCount ?? 0;
  if (truckVehicle && helperCount > truckVehicle.maxHelpers) {
    throw badRequest(
      `Maximum ${truckVehicle.maxHelpers} helpers allowed for ${truckVehicle.displayName}`,
      'MAX_HELPERS_EXCEEDED'
    );
  }

  let coupon: CouponRecord | null = null;
  if (params.couponCode && params.couponCode.trim()) {
    coupon = validateCouponForBooking(db, {
      code: params.couponCode,
      city: params.city,
      serviceType: params.serviceType,
      userId: params.userId,
    });
  }

  const refDate = params.scheduledAt ? new Date(params.scheduledAt) : new Date();
  const hourOfDay = Number.isNaN(refDate.getTime()) ? new Date().getHours() : refDate.getHours();

  const breakdown = calculateFareEstimate({
    pricing,
    pickup: params.pickup,
    drop: params.drop,
    distanceKm: params.distanceKm,
    durationMin: params.durationMin,
    helperCount,
    helperChargePerPerson: truckVehicle?.helperChargePerPerson ?? 0,
    coupon: coupon
      ? {
          discountType: coupon.discountType,
          discountValue: coupon.discountValue,
          maxDiscount: coupon.maxDiscount,
          minOrderAmount: coupon.minOrderAmount,
        }
      : null,
    hourOfDay,
  });

  return { pricing, truckVehicle, coupon, breakdown };
}
