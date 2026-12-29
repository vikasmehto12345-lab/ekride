import { Router } from 'express';
import { z } from 'zod';
import { fareEstimateSchema } from '@ekride/shared';
import type { AppContext } from '../context';
import { asyncHandler, parseSchema, sendSuccess } from '../errors';
import { createOptionalAuth } from '../middleware/auth';
import { mapCityPricing } from '../services/mappers';
import { computeFare } from '../services/pricingService';

const cityParamSchema = z
  .string()
  .trim()
  .min(2, 'City name must be at least 2 characters')
  .max(80, 'City name too long')
  .regex(/^[a-zA-Z\s-]+$/, 'City name contains invalid characters');

export function createFareRouter(ctx: AppContext): Router {
  const router = Router();
  const optionalAuth = createOptionalAuth(ctx);

  router.post(
    '/fare/estimate',
    optionalAuth,
    asyncHandler((req, res) => {
      const body = parseSchema(fareEstimateSchema, req.body);
      const { pricing, truckVehicle, coupon, breakdown } = computeFare(ctx.db, {
        city: body.city,
        serviceType: body.serviceType,
        vehicleType: body.vehicleType,
        pickup: body.pickup,
        drop: body.drop,
        distanceKm: body.distanceKm,
        durationMin: body.durationMin,
        helperCount: body.helperCount,
        couponCode: body.couponCode,
        scheduledAt: body.scheduledAt,
        userId: req.authUser?.id,
      });

      sendSuccess(res, {
        breakdown,
        pricing,
        truckVehicle,
        couponApplied: coupon
          ? {
              code: coupon.code,
              title: coupon.title,
              discountType: coupon.discountType,
              discountValue: coupon.discountValue,
              discountAmount: breakdown.discountAmount,
            }
          : null,
      });
    })
  );

  router.get(
    '/pricing/city/:city_id',
    asyncHandler((req, res) => {
      const cityId = parseSchema(cityParamSchema, req.params.city_id);
      const rows = ctx.db
        .prepare(
          `SELECT * FROM city_pricing
           WHERE LOWER(city) = LOWER(?) AND is_active = 1
           ORDER BY service_type ASC, base_fare ASC`
        )
        .all(cityId) as Record<string, unknown>[];

      sendSuccess(res, {
        city: rows[0] ? String(rows[0].city) : cityId,
        pricing: rows.map(mapCityPricing),
      });
    })
  );

  return router;
}
