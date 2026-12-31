import { AIRPORTS } from '../airport/airports';
import type { Airport, AirportId } from '../airport/airports';
import { DEG } from '../physics/math';

const EARTH_RADIUS_NM = 6371 / 1.852;

/** Great-circle distance (nm) and initial true bearing (deg); positions in radians. */
export function route(lat1: number, lon1: number, lat2: number, lon2: number) {
  const dLat = lat2 - lat1, dLon = lon2 - lon1;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return {
    distanceNm: 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(a))),
    bearingDeg: (Math.atan2(y, x) / DEG + 360) % 360,
  };
}

/** Middle of the airport's runways. */
export function airportCentre({ runways }: Airport) {
  const ends = runways.flatMap((r) => r.ends);
  const mean = (k: 'lat' | 'lon') => ends.reduce((sum, e) => sum + e[k], 0) / ends.length;
  return { lat: mean('lat'), lon: mean('lon') };
}

export interface NavInfo {
  airport: Airport;
  /** Airport code, or the name of a mission waypoint. */
  label: string;
  lat: number;
  lon: number;
  distanceNm: number;
  bearingDeg: number;
  /** Minutes at the current ground speed; null when too slow to be meaningful. */
  minutes: number | null;
}

const minutesTo = (nm: number, kt: number) => (kt > 20 ? (nm / kt) * 60 : null);

/** Guidance to a mission waypoint near an airport. */
export function navigateTo(
  lat: number, lon: number, groundSpeedKt: number, target: { name: string; lat: number; lon: number }, airport: AirportId,
): NavInfo {
  const r = route(lat, lon, target.lat, target.lon);
  return { airport: AIRPORTS[airport], label: target.name, lat: target.lat, lon: target.lon, ...r, minutes: minutesTo(r.distanceNm, groundSpeedKt) };
}

export function navigate(lat: number, lon: number, groundSpeedKt: number, destination: AirportId | 'nearest'): NavInfo {
  const candidates = destination === 'nearest' ? Object.values(AIRPORTS) : [AIRPORTS[destination]];
  let best: NavInfo | null = null;
  for (const airport of candidates) {
    const centre = airportCentre(airport);
    const r = route(lat, lon, centre.lat, centre.lon);
    if (!best || r.distanceNm < best.distanceNm) best = { airport, label: airport.id, ...centre, ...r, minutes: null };
  }
  best!.minutes = minutesTo(best!.distanceNm, groundSpeedKt);
  return best!;
}
