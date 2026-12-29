import { Linking } from 'react-native';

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

export async function fetchRouteCoordinates(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): Promise<{ distanceKm: number; durationMin: number; coordinates: [number, number][] }> {
  const straightKm = haversineKm(origin, destination);
  const fallback = {
    distanceKm: Number((straightKm * 1.25).toFixed(2)),
    durationMin: Math.max(3, Math.round(straightKm * 2.6)),
    coordinates: [
      [origin.lat, origin.lng],
      [destination.lat, destination.lng],
    ] as [number, number][],
  };

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson`;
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

export function openGoogleMapsNavigation(
  origin: { lat: number; lng: number } | null,
  destination: { lat: number; lng: number }
): void {
  const url = origin
    ? `https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lng}&destination=${destination.lat},${destination.lng}&travelmode=driving`
    : `https://www.google.com/maps/dir/?api=1&destination=${destination.lat},${destination.lng}&travelmode=driving`;
  void Linking.openURL(url);
}
