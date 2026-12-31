import { DEG } from '../physics/math';
import { gradeTerrain, localOffset } from './airports';
import { LAYOUTS, insidePolygon } from './layouts';

/** True if a point (radians, metres above sea level) is inside a building. */
export type ObstacleTest = (lat: number, lon: number, alt: number) => boolean;

/** Passenger bridges, in metres above the apron. */
export const BRIDGE = { halfWidth: 1.6, bottom: 3.9, top: 7.1 };

interface Obstacle {
  p: number[];
  /** Metres above the airport ground. */
  bottom: number;
  top: number;
}

/** Outline of one straight piece of a passenger bridge. */
export function bridgeOutline(x0: number, y0: number, x1: number, y1: number): number[] {
  const l = Math.hypot(x1 - x0, y1 - y0) || 1;
  const nx = (-(y1 - y0) / l) * BRIDGE.halfWidth, ny = ((x1 - x0) / l) * BRIDGE.halfWidth;
  return [x0 - nx, y0 - ny, x1 - nx, y1 - ny, x1 + nx, y1 + ny, x0 + nx, y0 + ny];
}

const SITES = Object.values(LAYOUTS).map(({ origin, buildings, bridges }) => {
  const list: Obstacle[] = buildings.map((b) => ({ p: b.p, bottom: 0, top: b.height }));
  for (const p of bridges) {
    for (let i = 0; i + 3 < p.length; i += 2) {
      list.push({ p: bridgeOutline(p[i], p[i + 1], p[i + 2], p[i + 3]), bottom: BRIDGE.bottom, top: BRIDGE.top });
    }
  }
  return {
    lat: origin[0] * DEG,
    lon: origin[1] * DEG,
    list: list.map((o) => {
      const xs = o.p.filter((_, i) => i % 2 === 0), ys = o.p.filter((_, i) => i % 2 === 1);
      return { ...o, west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) };
    }),
  };
});

export const hitsBuilding: ObstacleTest = (lat, lon, alt) => {
  for (const site of SITES) {
    const [x, y] = localOffset(site.lat, site.lon, lat, lon);
    if (Math.abs(x) > 4000 || Math.abs(y) > 4000) continue;
    for (const o of site.list) {
      if (x < o.west || x > o.east || y < o.south || y > o.north || !insidePolygon(o.p, x, y)) continue;
      const height = alt - gradeTerrain(lat, lon, 0);
      if (height > o.bottom && height < o.top) return true;
    }
  }
  return false;
};
