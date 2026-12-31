import { DEG, lerp, smoothstep } from '../physics/math';

const EARTH_RADIUS = 6371000;
const FT = 0.3048;

export type AirportId = 'RCSS' | 'RCTP' | 'RCMQ' | 'RCKH';

export interface RunwayEnd {
  name: string;
  lat: number;
  lon: number;
  /** Metres above sea level. */
  elevation: number;
  /** Displaced threshold (m). */
  displaced: number;
}

export interface Runway {
  airport: AirportId;
  width: number;
  length: number;
  /** True heading from the first end to the second (rad). */
  heading: number;
  ends: [RunwayEnd, RunwayEnd];
}

export interface Airport {
  id: AirportId;
  name: string;
  city: string;
  /** The official orthophoto is pixelated here because the airfield has military use. */
  imageryMasked?: boolean;
  runways: Runway[];
}

/** Offset in metres (east, north) from one position to another; angles in radians. */
export function localOffset(lat0: number, lon0: number, lat: number, lon: number): [number, number] {
  return [(lon - lon0) * Math.cos(lat0) * EARTH_RADIUS, (lat - lat0) * EARTH_RADIUS];
}

export function offsetPosition(lat: number, lon: number, east: number, north: number) {
  return { lat: lat + north / EARTH_RADIUS, lon: lon + east / (EARTH_RADIUS * Math.cos(lat)) };
}

type EndData = [name: string, latDeg: number, lonDeg: number, elevationFt: number, displacedFt: number];

function runway(airport: AirportId, widthFt: number, a: EndData, b: EndData): Runway {
  const [ea, eb] = [a, b].map(([name, lat, lon, elev, disp]) => ({
    name, lat: lat * DEG, lon: lon * DEG, elevation: elev * FT, displaced: disp * FT,
  }));
  const [e, n] = localOffset(ea.lat, ea.lon, eb.lat, eb.lon);
  return { airport, width: widthFt * FT, length: Math.hypot(e, n), heading: Math.atan2(e, n), ends: [ea, eb] };
}

/** Runway geometry from OurAirports (public domain); see docs/DATA_SOURCES.md. */
export const AIRPORTS: Record<AirportId, Airport> = {
  RCSS: {
    id: 'RCSS', name: '臺北松山機場', city: '臺北', imageryMasked: true,
    runways: [runway('RCSS', 197, ['10', 25.0699005, 121.5400009, 13, 0], ['28', 25.0690994, 121.5660019, 14, 0])],
  },
  RCTP: {
    id: 'RCTP', name: '桃園國際機場', city: '桃園',
    runways: [
      runway('RCTP', 197, ['05L', 25.0729008, 121.2160034, 73, 0], ['23R', 25.0944748, 121.2433777, 62, 0]),
      runway('RCTP', 197, ['05R', 25.0608425, 121.2234879, 106, 347], ['23L', 25.0832996, 121.2519989, 95, 1167]),
    ],
  },
  RCMQ: {
    id: 'RCMQ', name: '臺中清泉崗機場', city: '臺中', imageryMasked: true,
    runways: [runway('RCMQ', 148, ['18', 24.2814999, 120.6200027, 653, 0], ['36', 24.2485008, 120.6220016, 663, 0])],
  },
  RCKH: {
    id: 'RCKH', name: '高雄國際機場', city: '高雄',
    runways: [runway('RCKH', 197, ['09', 22.5776005, 120.3349991, 20, 525], ['27', 22.5765991, 120.3649979, 30, 1477])],
  },
};

export const RUNWAYS = Object.values(AIRPORTS).flatMap((a) => a.runways);

/** Position in runway axes: metres along from the first end, and to the right of the centreline. */
export function runwayCoords(r: Runway, lat: number, lon: number): [along: number, across: number] {
  const [e, n] = localOffset(r.ends[0].lat, r.ends[0].lon, lat, lon);
  const s = Math.sin(r.heading), c = Math.cos(r.heading);
  return [e * s + n * c, e * c - n * s];
}

const FLAT_MARGIN = 120;
const BLEND = 450;
const REACH = FLAT_MARGIN + BLEND;

/** True if a box (radians) could be affected by airport grading. */
export function touchesAirport(west: number, south: number, east: number, north: number): boolean {
  const pad = (REACH + 100) / EARTH_RADIUS;
  return RUNWAYS.some(({ ends: [a, b] }) =>
    Math.min(a.lon, b.lon) - pad * 1.2 < east && Math.max(a.lon, b.lon) + pad * 1.2 > west &&
    Math.min(a.lat, b.lat) - pad < north && Math.max(a.lat, b.lat) + pad > south);
}

/**
 * Grades raw terrain to the published runway elevations. Global elevation data is
 * too coarse for a smooth runway, so terrain blends into the runway plane nearby.
 */
export function gradeTerrain(lat: number, lon: number, natural: number): number {
  let sum = 0;
  let weights = 0;
  let strongest = 0;
  for (const r of RUNWAYS) {
    if (Math.abs(lat - r.ends[0].lat) > 0.002 || Math.abs(lon - r.ends[0].lon) > 0.002) continue;
    const [along, across] = runwayCoords(r, lat, lon);
    const outside = Math.hypot(
      Math.max(0, -along, along - r.length),
      Math.max(0, Math.abs(across) - r.width / 2),
    );
    const w = 1 - smoothstep(FLAT_MARGIN, REACH, outside);
    if (w <= 0) continue;
    const t = Math.min(1, Math.max(0, along / r.length));
    // Cubed so that the nearest runway dominates between parallel runways.
    const k = w * w * w;
    sum += k * lerp(r.ends[0].elevation, r.ends[1].elevation, t);
    weights += k;
    strongest = Math.max(strongest, w);
  }
  return weights > 0 ? lerp(natural, sum / weights, strongest) : natural;
}

/** Start point on the runway, lined up for take-off. */
export function takeoffPosition(r: Runway, end: 0 | 1, inset = 60) {
  const from = r.ends[end];
  const to = r.ends[end === 0 ? 1 : 0];
  const heading = r.heading + (end === 0 ? 0 : Math.PI);
  return {
    ...offsetPosition(from.lat, from.lon, Math.sin(heading) * inset, Math.cos(heading) * inset),
    heading,
    elevation: lerp(from.elevation, to.elevation, inset / r.length),
  };
}
