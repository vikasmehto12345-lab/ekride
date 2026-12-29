import { Router } from 'express';
import { z } from 'zod';
import { fareEstimateSchema } from '@ekride/shared';
import type { AppContext } from '../context';
import { asyncHandler, parseSchema, sendSuccess } from '../errors';
import { createOptionalAuth } from '../middleware/auth';
import { mapCityPricing } from '../services/mappers';
import { computeFare } from '../services/pricingService';
import { enforceCityZoneRulesSync, listCityZonesCached } from '../services/zoneService';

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
    asyncHandler(async (req, res) => {
      const body = parseSchema(fareEstimateSchema, req.body);
      enforceCityZoneRulesSync(ctx.db, {
        city: body.city,
        pickup: body.pickup,
        drop: body.drop,
      });

      const roundedKey = `fare:${body.city.toLowerCase()}:${body.serviceType}:${
        body.vehicleType || 'default'
      }:${body.pickup.lat.toFixed(3)},${body.pickup.lng.toFixed(3)}:${body.drop.lat.toFixed(
        3
      )},${body.drop.lng.toFixed(3)}:${body.distanceKm ?? 'h'}:${body.helperCount}:${
        body.couponCode?.toUpperCase() || ''
      }`;

      if (!body.couponCode && !body.scheduledAt) {
        const cached = await ctx.cache.getJson<Record<string, unknown>>(roundedKey);
        if (cached) {
          sendSuccess(res, cached);
          return;
        }
      }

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

      const responsePayload = {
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
      };

      if (!body.couponCode && !body.scheduledAt) {
        await ctx.cache.setJson(roundedKey, responsePayload, 30);
      }

      sendSuccess(res, responsePayload);
    })
  );

  router.get(
    '/pricing/city/:city_id',
    asyncHandler(async (req, res) => {
      const cityId = parseSchema(cityParamSchema, req.params.city_id);
      const cacheKey = `pricing:city:${cityId.toLowerCase()}`;
      const cached = await ctx.cache.getJson<Record<string, unknown>>(cacheKey);
      if (cached) {
        sendSuccess(res, cached);
        return;
      }

      const rows = ctx.db
        .prepare(
          `SELECT * FROM city_pricing
           WHERE LOWER(city) = LOWER(?) AND is_active = 1
           ORDER BY service_type ASC, base_fare ASC`
        )
        .all(cityId) as Record<string, unknown>[];

      const payload = {
        city: rows[0] ? String(rows[0].city) : cityId,
        pricing: rows.map(mapCityPricing),
      };
      await ctx.cache.setJson(cacheKey, payload, 120);
      sendSuccess(res, payload);
    })
  );

  router.get(
    '/zones/active',
    asyncHandler(async (_req, res) => {
      const zones = await listCityZonesCached(ctx.db, ctx.cache);
      const toPublicZone = (z: (typeof zones)[number]) => ({
        id: z.id,
        city: z.city,
        centerLat: z.centerLat,
        centerLng: z.centerLng,
        serviceRadiusKm: z.serviceRadiusKm,
        isActive: z.isActive,
        isLocked: z.isLocked,
        lockExclusive: z.lockExclusive,
        cityHeadName: z.cityHeadName,
      });
      const lockedCity = zones.find((z) => z.lockExclusive);
      sendSuccess(res, {
        lockedCity: lockedCity ? toPublicZone(lockedCity) : null,
        zones: zones.filter((z) => z.isActive).map(toPublicZone),
      });
    })
  );

  return router;
}
