import type { AirportId } from './airports';
import RCSS from './layouts/RCSS.json';
import RCTP from './layouts/RCTP.json';

export interface Building {
  kind: string;
  name: string;
  height: number;
  /** Footprint, counter-clockwise: x, y, x, y... */
  p: number[];
}

/**
 * Ground plan of an airport in metres from its origin (x east, y north).
 * Derived from OpenStreetMap under the ODbL; see docs/DATA_SOURCES.md.
 */
export interface Layout {
  /** Degrees. */
  origin: number[];
  taxiways: { ref: string; p: number[] }[];
  aprons: number[][];
  stands: { ref: string; p: number[] }[];
  /** Holding lines: x, y and the direction towards the runway. */
  holds: number[][];
  buildings: Building[];
  bridges: number[][];
}

export const LAYOUTS: Partial<Record<AirportId, Layout>> = { RCSS, RCTP };

/** Crossing test; works for any simple polygon. */
export function insidePolygon(p: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
  }
  return inside;
}

/** Distance from a point to a polyline. */
export function distanceToPath(p: number[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const dx = p[i + 2] - p[i], dy = p[i + 3] - p[i + 1];
    const t = Math.min(1, Math.max(0, ((x - p[i]) * dx + (y - p[i + 1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - p[i] - dx * t, y - p[i + 1] - dy * t));
  }
  return best;
}
