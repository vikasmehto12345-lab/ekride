import { Router } from 'express';
import { bookTruckSchema } from '@ekride/shared';
import type { AppContext } from '../context';
import { asyncHandler, parseSchema, sendSuccess } from '../errors';
import { createRequireAuth } from '../middleware/auth';
import { createBookingRecord } from '../services/bookingService';
import { mapTruckVehicle } from '../services/mappers';

export function createTruckRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  router.get(
    '/truck/vehicles',
    asyncHandler(async (_req, res) => {
      const cacheKey = 'truck:vehicles:active';
      const cached = await ctx.cache.getJson<ReturnType<typeof mapTruckVehicle>[]>(cacheKey);
      if (cached) {
        sendSuccess(res, cached);
        return;
      }

      const rows = ctx.db
        .prepare('SELECT * FROM truck_vehicles WHERE is_active = 1 ORDER BY capacity_kg ASC')
        .all() as Record<string, unknown>[];
      const mapped = rows.map(mapTruckVehicle);
      await ctx.cache.setJson(cacheKey, mapped, 300);
      sendSuccess(res, mapped);
    })
  );

  router.post(
    '/truck/book',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(bookTruckSchema, req.body);
      const booking = createBookingRecord(ctx, req.authUser!.id, {
        serviceType: 'truck',
        vehicleType: body.vehicleType,
        city: body.city,
        pickup: body.pickup,
        drop: body.drop,
        paymentMethod: body.paymentMethod,
        couponCode: body.couponCode,
        scheduledAt: body.scheduledAt,
        truck: {
          cargoDescription: body.cargoDescription,
          estimatedWeightKg: body.estimatedWeightKg,
          helperCount: body.helperCount,
          pickupFloor: body.pickupFloor,
          dropFloor: body.dropFloor,
          hasLiftPickup: body.hasLiftPickup,
          hasLiftDrop: body.hasLiftDrop,
          loadingUnloadingNotes: body.loadingUnloadingNotes,
        },
      });

      if (body.cargoPhotoUrl) {
        ctx.db
          .prepare('UPDATE truck_bookings SET cargo_photo_url = ? WHERE booking_id = ?')
          .run(body.cargoPhotoUrl, booking.id);
        if (booking.truckDetails) {
          booking.truckDetails.cargoPhotoUrl = body.cargoPhotoUrl;
        }
      }

      sendSuccess(res, booking, 201, 'Truck booking created');
    })
  );

  return router;
}
