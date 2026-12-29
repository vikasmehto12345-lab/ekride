import { Linking } from 'react-native';

export interface PlaceSuggestion {
  displayName: string;
  shortName: string;
  city: string;
  lat: number;
  lng: number;
}

export interface RouteSummary {
  distanceKm: number;
  durationMin: number;
  coordinates: [number, number][];
}

const DEFAULT_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'EkrideApp/1.0 (https://ekride-admin-328117386234.asia-southeast1.run.app)',
};

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
  return Math.max(0.5, Number((R * c).toFixed(2)));
}

function extractCity(address: Record<string, string> | undefined, fallback = 'India'): string {
  if (!address) return fallback;
  return (
    address.city ||
    address.town ||
    address.village ||
    address.suburb ||
    address.state_district ||
    address.county ||
    address.state ||
    fallback
  );
}

async function searchPlacesPhoton(query: string): Promise<PlaceSuggestion[]> {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=6`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          name?: string;
          street?: string;
          city?: string;
          district?: string;
          county?: string;
          state?: string;
          country?: string;
        };
      }>;
    };
    const results: PlaceSuggestion[] = [];
    for (const f of data.features ?? []) {
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const p = f.properties ?? {};
      const city = p.city || p.district || p.county || p.state || 'India';
      const shortName =
        [p.name, p.street, city].filter(Boolean).slice(0, 2).join(', ') ||
        `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      const displayName =
        [p.name, p.street, p.city, p.state, p.country].filter(Boolean).join(', ') || shortName;
      results.push({ displayName, shortName, city, lat, lng });
    }
    return results;
  } catch {
    return [];
  }
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const searchCache = new Map<string, { expiresAt: number; data: PlaceSuggestion[] }>();
const reverseCache = new Map<string, { expiresAt: number; data: { address: string; city: string } }>();
const routeCache = new Map<string, { expiresAt: number; data: RouteSummary }>();

export async function searchPlaces(query: string): Promise<PlaceSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 3) return [];

  const cacheKey = trimmed.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&countrycodes=in&limit=6&q=${encodeURIComponent(
      trimmed
    )}`;
    const res = await fetch(url, { headers: DEFAULT_HEADERS });
    if (res.ok) {
      const text = await res.text();
      const items = JSON.parse(text) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
        name?: string;
        address?: Record<string, string>;
      }>;
      if (Array.isArray(items) && items.length > 0) {
        const mapped = items
          .map((item) => {
            const lat = Number(item.lat);
            const lng = Number(item.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            const displayName = item.display_name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
            return {
              displayName,
              shortName:
                item.name ||
                displayName
                  .split(',')
                  .slice(0, 2)
                  .join(',')
                  .trim(),
              city: extractCity(item.address),
              lat,
              lng,
            };
          })
          .filter((v): v is PlaceSuggestion => v !== null);
        if (mapped.length > 0) {
          searchCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: mapped });
          return mapped;
        }
      }
    }
  } catch {
    // Fall through to Photon fallback
  }

  const fallbackResults = await searchPlacesPhoton(trimmed);
  if (fallbackResults.length > 0) {
    searchCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: fallbackResults });
  }
  return fallbackResults;
}

export async function reverseGeocode(
  lat: number,
  lng: number
): Promise<{ address: string; city: string }> {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = reverseCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&lat=${lat}&lon=${lng}`;
    const res = await fetch(url, { headers: DEFAULT_HEADERS });
    if (!res.ok) {
      return { address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, city: 'India' };
    }
    const text = await res.text();
    const data = JSON.parse(text) as {
      display_name?: string;
      address?: Record<string, string>;
    };
    const city = extractCity(data.address, 'India');
    const shortAddr = data.display_name
      ? data.display_name.split(',').slice(0, 3).join(',').trim()
      : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const result = { address: shortAddr, city };
    reverseCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data: result });
    return result;
  } catch {
    return { address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, city: 'India' };
  }
}

export async function fetchRouteAndDistance(
  pickup: { lat: number; lng: number },
  drop: { lat: number; lng: number }
): Promise<RouteSummary> {
  const routeKey = `${pickup.lat.toFixed(4)},${pickup.lng.toFixed(4)}->${drop.lat.toFixed(4)},${drop.lng.toFixed(4)}`;
  const cached = routeCache.get(routeKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const straightKm = haversineKm(pickup, drop);
  const fallback: RouteSummary = {
    distanceKm: Number((straightKm * 1.25).toFixed(2)),
    durationMin: Math.max(3, Math.round(straightKm * 2.8)),
    coordinates: [
      [pickup.lat, pickup.lng],
      [drop.lat, drop.lng],
    ],
  };

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${pickup.lng},${pickup.lat};${drop.lng},${drop.lat}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (!res.ok) return fallback;
    const json = (await res.json()) as {
      routes?: Array<{
        distance: number;
        duration: number;
        geometry?: { coordinates?: [number, number][] };
      }>;
    };
    const route = json.routes?.[0];
    if (!route) return fallback;

    const coords: [number, number][] = (route.geometry?.coordinates ?? []).map(([lng, lat]) => [
      lat,
      lng,
    ]);
    const summary: RouteSummary = {
      distanceKm: Math.max(0.5, Number((route.distance / 1000).toFixed(2))),
      durationMin: Math.max(2, Math.round(route.duration / 60)),
      coordinates: coords.length >= 2 ? coords : fallback.coordinates,
    };
    routeCache.set(routeKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: summary });
    return summary;
  } catch {
    return fallback;
  }
}

export function openGoogleMapsDirections(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): void {
  const url = `https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lng}&destination=${destination.lat},${destination.lng}&travelmode=driving`;
  void Linking.openURL(url);
}
