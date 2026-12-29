import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { haversineKm, type GeoPoint } from '@ekride/shared';
import type { AppCache } from '../cache';
import { nowIso } from '../db';
import { badRequest, forbidden } from '../errors';

export interface CityZoneRecord {
  id: string;
  city: string;
  centerLat: number;
  centerLng: number;
  serviceRadiusKm: number;
  isActive: boolean;
  isLocked: boolean;
  lockExclusive: boolean;
  cityHeadName: string | null;
  cityHeadPhone: string | null;
  cityHeadEmail: string | null;
  createdAt: string;
  updatedAt: string;
}

export function mapCityZone(row: Record<string, unknown>): CityZoneRecord {
  return {
    id: String(row.id),
    city: String(row.city),
    centerLat: Number(row.center_lat),
    centerLng: Number(row.center_lng),
    serviceRadiusKm: Number(row.service_radius_km),
    isActive: Number(row.is_active) === 1,
    isLocked: Number(row.is_locked) === 1,
    lockExclusive: Number(row.lock_exclusive) === 1,
    cityHeadName: row.city_head_name ? String(row.city_head_name) : null,
    cityHeadPhone: row.city_head_phone ? String(row.city_head_phone) : null,
    cityHeadEmail: row.city_head_email ? String(row.city_head_email) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function listCityZonesCached(
  db: DatabaseSync,
  cache?: AppCache
): Promise<CityZoneRecord[]> {
  if (cache) {
    const cached = await cache.getJson<CityZoneRecord[]>('zones:all');
    if (cached) return cached;
  }
  const rows = db
    .prepare(
      `SELECT * FROM city_zones
       ORDER BY lock_exclusive DESC, is_active DESC, city ASC`
    )
    .all() as Record<string, unknown>[];
  const zones = rows.map(mapCityZone);
  if (cache) {
    await cache.setJson('zones:all', zones, 60);
  }
  return zones;
}

export function listCityZonesSync(db: DatabaseSync): CityZoneRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM city_zones
       ORDER BY lock_exclusive DESC, is_active DESC, city ASC`
    )
    .all() as Record<string, unknown>[];
  return rows.map(mapCityZone);
}

export function enforceCityZoneRulesSync(
  db: DatabaseSync,
  opts: { city: string; pickup: GeoPoint; drop: GeoPoint }
): void {
  const zones = listCityZonesSync(db);
  if (zones.length === 0) return;

  const exclusiveZones = zones.filter((z) => z.lockExclusive);
  if (exclusiveZones.length > 0) {
    const matchingExclusive = exclusiveZones.find((z) => {
      if (!z.isActive) return false;
      const pDist = haversineKm({ lat: z.centerLat, lng: z.centerLng }, opts.pickup);
      const dDist = haversineKm({ lat: z.centerLat, lng: z.centerLng }, opts.drop);
      return pDist <= z.serviceRadiusKm && dDist <= z.serviceRadiusKm;
    });

    if (!matchingExclusive) {
      const primary = exclusiveZones[0];
      if (!primary.isActive) {
        throw forbidden(
          `Service is currently paused in locked city ${primary.city}.`,
          'CITY_DISABLED'
        );
      }
      throw forbidden(
        `Bookings are currently locked to ${primary.city} within a ${primary.serviceRadiusKm} km service circle.`,
        'CITY_LOCKED'
      );
    }
    return;
  }

  const matchedZone = zones.find(
    (z) => z.city.trim().toLowerCase() === opts.city.trim().toLowerCase()
  );
  if (!matchedZone) return;

  if (!matchedZone.isActive) {
    throw forbidden(
      `Service is currently turned OFF in ${matchedZone.city} by Ekride Admin.`,
      'CITY_DISABLED'
    );
  }

  if (matchedZone.isLocked) {
    const pickupDist = haversineKm(
      { lat: matchedZone.centerLat, lng: matchedZone.centerLng },
      opts.pickup
    );
    const dropDist = haversineKm(
      { lat: matchedZone.centerLat, lng: matchedZone.centerLng },
      opts.drop
    );
    if (pickupDist > matchedZone.serviceRadiusKm || dropDist > matchedZone.serviceRadiusKm) {
      throw badRequest(
        `Pickup (${pickupDist} km) or Drop (${dropDist} km) is outside the locked ${matchedZone.serviceRadiusKm} km service circle for ${matchedZone.city}.`,
        'OUTSIDE_SERVICE_ZONE'
      );
    }
  }
}

export function logAdminAudit(
  db: DatabaseSync,
  entry: {
    adminId: string;
    adminEmail?: string | null;
    action: string;
    targetType: string;
    targetId?: string | null;
    city?: string | null;
    details?: Record<string, unknown>;
    ipAddress?: string | null;
  }
): void {
  db.prepare(
    `INSERT INTO admin_audit_logs (
      id, admin_id, admin_email, action, target_type, target_id, city, details, ip_address, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    entry.adminId,
    entry.adminEmail ?? null,
    entry.action,
    entry.targetType,
    entry.targetId ?? null,
    entry.city ?? null,
    JSON.stringify(entry.details ?? {}),
    entry.ipAddress ?? null,
    nowIso()
  );
}
