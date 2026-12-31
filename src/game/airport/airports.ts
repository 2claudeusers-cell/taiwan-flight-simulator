import { cityGround, touchesCity } from '../city/ground';
import { DEG, lerp, smoothstep } from '../physics/math';
import { LAYOUTS } from './layouts';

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

/** Local metres of an airport (x east, y north) to a position in radians. */
export function layoutPosition(id: AirportId, x: number, y: number) {
  const [lat, lon] = LAYOUTS[id]!.origin;
  return offsetPosition(lat * DEG, lon * DEG, x, y);
}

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

type Point = [number, number];

/** Convex hull, counter-clockwise (monotone chain). */
export function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = out.slice(-2);
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Distance from a point to a convex polygon; 0 inside. */
function distanceToHull(hull: Point[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const [ax, ay] = hull[i];
    const [bx, by] = hull[(i + 1) % hull.length];
    const dx = bx - ax, dy = by - ay;
    if (dx * (y - ay) - dy * (x - ax) >= 0) continue;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best === Infinity ? 0 : best;
}

/** The levelled ground of each airport: everything between its runways, taxiways, aprons and buildings. */
const ZONES = Object.values(AIRPORTS).map(({ id, runways }) => {
  const layout = LAYOUTS[id];
  const { lat, lon } = layout ? { lat: layout.origin[0] * DEG, lon: layout.origin[1] * DEG } : runways[0].ends[0];
  const points: Point[] = [];
  for (const r of runways) {
    const s = Math.sin(r.heading), c = Math.cos(r.heading);
    for (const end of r.ends) {
      const [x, y] = localOffset(lat, lon, end.lat, end.lon);
      for (const side of [-1, 1]) points.push([x + (side * c * r.width) / 2, y - (side * s * r.width) / 2]);
    }
  }
  if (layout) {
    const paths = [...layout.taxiways.map((t) => t.p), ...layout.aprons, ...layout.buildings.map((b) => b.p)];
    for (const p of paths) for (let i = 0; i < p.length; i += 2) points.push([p[i], p[i + 1]]);
  }
  const hull = convexHull(points);
  const xs = hull.map((p) => p[0]), ys = hull.map((p) => p[1]);
  const low = offsetPosition(lat, lon, Math.min(...xs) - REACH, Math.min(...ys) - REACH);
  const high = offsetPosition(lat, lon, Math.max(...xs) + REACH, Math.max(...ys) + REACH);
  return { lat, lon, hull, runways, west: low.lon, south: low.lat, east: high.lon, north: high.lat };
});

/** True if a box (radians) contains ground that gradeTerrain changes. */
export function touchesGraded(west: number, south: number, east: number, north: number): boolean {
  return touchesCity(west, south, east, north) ||
    ZONES.some((z) => z.west < east && z.east > west && z.south < north && z.north > south);
}

/**
 * Grades raw terrain to the published runway elevations. Global elevation data is too
 * coarse for smooth pavement, so airport ground is levelled and blends into the terrain around it.
 * Central Taipei is brought down to street level first.
 */
export function gradeTerrain(lat: number, lon: number, raw: number): number {
  const natural = cityGround(lat, lon, raw);
  for (const z of ZONES) {
    if (lat < z.south || lat > z.north || lon < z.west || lon > z.east) continue;
    const [x, y] = localOffset(z.lat, z.lon, lat, lon);
    const w = 1 - smoothstep(FLAT_MARGIN, REACH, distanceToHull(z.hull, x, y));
    if (w <= 0) continue;
    let sum = 0;
    let weights = 0;
    for (const r of z.runways) {
      const [along, across] = runwayCoords(r, lat, lon);
      const outside = Math.hypot(Math.max(0, -along, along - r.length), Math.max(0, Math.abs(across) - r.width / 2));
      // The nearest runway dominates, so each one keeps its own published slope.
      const k = 1 / (60 + outside) ** 2;
      sum += k * lerp(r.ends[0].elevation, r.ends[1].elevation, Math.min(1, Math.max(0, along / r.length)));
      weights += k;
    }
    return lerp(natural, sum / weights, w);
  }
  return natural;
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
