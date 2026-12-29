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

export async function searchPlaces(query: string): Promise<PlaceSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 3) return [];
  const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&countrycodes=in&limit=6&q=${encodeURIComponent(
    trimmed
  )}`;
  const res = await fetch(url, { headers: DEFAULT_HEADERS });
  if (!res.ok) return [];
  const items = (await res.json()) as Array<{
    display_name: string;
    lat: string;
    lon: string;
    name?: string;
    address?: Record<string, string>;
  }>;
  return items.map((item) => ({
    displayName: item.display_name,
    shortName:
      item.name ||
      item.display_name
        .split(',')
        .slice(0, 2)
        .join(',')
        .trim(),
    city: extractCity(item.address),
    lat: Number(item.lat),
    lng: Number(item.lon),
  }));
}

export async function reverseGeocode(
  lat: number,
  lng: number
): Promise<{ address: string; city: string }> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&lat=${lat}&lon=${lng}`;
    const res = await fetch(url, { headers: DEFAULT_HEADERS });
    if (!res.ok) {
      return { address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, city: 'India' };
    }
    const data = (await res.json()) as {
      display_name?: string;
      address?: Record<string, string>;
    };
    const city = extractCity(data.address, 'India');
    const shortAddr = data.display_name
      ? data.display_name.split(',').slice(0, 3).join(',').trim()
      : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    return { address: shortAddr, city };
  } catch {
    return { address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, city: 'India' };
  }
}

export async function fetchRouteAndDistance(
  pickup: { lat: number; lng: number },
  drop: { lat: number; lng: number }
): Promise<RouteSummary> {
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
    return {
      distanceKm: Math.max(0.5, Number((route.distance / 1000).toFixed(2))),
      durationMin: Math.max(2, Math.round(route.duration / 60)),
      coordinates: coords.length >= 2 ? coords : fallback.coordinates,
    };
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
