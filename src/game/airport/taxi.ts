import { DEG } from '../physics/math';
import { AIRPORTS, layoutPosition, localOffset, runwayCoords, takeoffPosition } from './airports';
import type { AirportId } from './airports';
import { LAYOUTS, distanceToPath } from './layouts';

/** Remote stands where an aircraft can taxi straight out: local metres and heading in degrees. */
const RAMPS: Partial<Record<AirportId, [x: number, y: number, headingDeg: number]>> = {
  RCSS: [33.2, -252, 1.7],
  RCTP: [-58, -714.4, 139.8],
};

export function rampStart(id: AirportId) {
  const ramp = RAMPS[id];
  return ramp ? { ...layoutPosition(id, ramp[0], ramp[1]), heading: ramp[2] * DEG } : null;
}

/** Position in the local metres of an airport. */
export function toLayout(id: AirportId, lat: number, lon: number): [number, number] {
  const [lat0, lon0] = LAYOUTS[id]!.origin;
  return localOffset(lat0 * DEG, lon0 * DEG, lat, lon);
}

interface Node {
  x: number;
  y: number;
  next: Map<string, number>;
}

/** Shortest taxi route from a position to a runway end, as x, y pairs. Empty if there is none. */
export function taxiRoute(id: AirportId, lat: number, lon: number, runway: number, end: 0 | 1): number[] {
  const layout = LAYOUTS[id];
  if (!layout) return [];
  const nodes = new Map<string, Node>();
  const node = (x: number, y: number) => {
    const key = `${x},${y}`;
    if (!nodes.has(key)) nodes.set(key, { x, y, next: new Map() });
    return key;
  };
  const { runways } = AIRPORTS[id];
  for (const { p } of [...layout.taxiways, ...layout.stands]) {
    for (let i = 0; i + 3 < p.length; i += 2) {
      const a = node(p[i], p[i + 1]), b = node(p[i + 2], p[i + 3]);
      const mid = layoutPosition(id, (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
      const onRunway = runways.some((r) => {
        const [along, across] = runwayCoords(r, mid.lat, mid.lon);
        return along > 0 && along < r.length && Math.abs(across) < r.width / 2;
      });
      // Runways are for taking off; only use them where there is no other way.
      const cost = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]) * (onRunway ? 8 : 1);
      nodes.get(a)!.next.set(b, cost);
      nodes.get(b)!.next.set(a, cost);
    }
  }
  const nearest = (x: number, y: number, allowed: (key: string) => boolean = () => true) => {
    let best = '', distance = Infinity;
    for (const [key, n] of nodes) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < distance && allowed(key)) [best, distance] = [key, d];
    }
    return best;
  };

  const start = nearest(...toLayout(id, lat, lon));
  const cost = new Map([[start, 0]]);
  const from = new Map<string, string>();
  const open = new Set([start]);
  while (open.size) {
    let at = '';
    for (const key of open) if (!at || cost.get(key)! < cost.get(at)!) at = key;
    open.delete(at);
    for (const [next, d] of nodes.get(at)!.next) {
      const total = cost.get(at)! + d;
      if (total >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, total);
      from.set(next, at);
      open.add(next);
    }
  }
  const target = takeoffPosition(runways[runway], end);
  const [tx, ty] = toLayout(id, target.lat, target.lon);
  // Only connected points count.
  let at: string | undefined = nearest(tx, ty, (key) => cost.has(key));
  const path: number[] = [];
  for (; at; at = from.get(at)) path.unshift(nodes.get(at)!.x, nodes.get(at)!.y);
  return [...path, tx, ty];
}

/** Metres left along a route from the closest point on it, and how far off the route we are. */
export function routeProgress(p: number[], x: number, y: number): { left: number; off: number } {
  let left = 0;
  let result = { left: 0, off: Infinity };
  for (let i = p.length - 4; i >= 0; i -= 2) {
    const dx = p[i + 2] - p[i], dy = p[i + 3] - p[i + 1];
    const l = Math.hypot(dx, dy);
    const t = Math.min(1, Math.max(0, ((x - p[i]) * dx + (y - p[i + 1]) * dy) / (l * l || 1)));
    const off = Math.hypot(x - p[i] - dx * t, y - p[i + 1] - dy * t);
    if (off < result.off) result = { left: left + l * (1 - t), off };
    left += l;
  }
  return result;
}

/** Name of the taxiway at a position, or an empty string. */
export function taxiwayAt(id: AirportId, x: number, y: number): string {
  let best = '', distance = 14;
  for (const { ref, p } of LAYOUTS[id]?.taxiways ?? []) {
    if (!ref) continue;
    const d = distanceToPath(p, x, y);
    if (d < distance) [best, distance] = [ref, d];
  }
  return best;
}
