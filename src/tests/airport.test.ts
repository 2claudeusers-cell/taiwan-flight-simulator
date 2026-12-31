import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../game/aircraft/config';
import { AIRPORTS, convexHull, gradeTerrain, layoutPosition, takeoffPosition } from '../game/airport/airports';
import type { AirportId } from '../game/airport/airports';
import { LAYOUTS, distanceToPath, insidePolygon } from '../game/airport/layouts';
import { hitsBuilding } from '../game/airport/obstacles';
import { rampStart, routeProgress, taxiRoute, taxiwayAt, toLayout } from '../game/airport/taxi';
import { FlightModel } from '../game/physics/FlightModel';
import { clamp } from '../game/physics/math';

const IDS = Object.keys(LAYOUTS) as AirportId[];
const length = (p: number[]) => {
  let l = 0;
  for (let i = 0; i + 3 < p.length; i += 2) l += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
  return l;
};

describe('airport ground', () => {
  it('is level enough to taxi on, whatever the raw terrain says', () => {
    for (const id of IDS) {
      for (const { p } of LAYOUTS[id]!.taxiways) {
        for (let i = 0; i + 3 < p.length; i += 2) {
          const run = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
          if (run < 5) continue;
          const a = layoutPosition(id, p[i], p[i + 1]), b = layoutPosition(id, p[i + 2], p[i + 3]);
          const rise = gradeTerrain(b.lat, b.lon, 0) - gradeTerrain(a.lat, a.lon, 300);
          expect(Math.abs(rise / run)).toBeLessThan(0.03);
        }
      }
    }
  });
  it('builds convex hulls', () => {
    expect(convexHull([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2], [1, 0]])).toHaveLength(4);
  });
});

describe('taxi routes', () => {
  it('lead from the ramp to every runway end without crossing a building', () => {
    for (const id of IDS) {
      const ramp = rampStart(id)!;
      const [x, y] = toLayout(id, ramp.lat, ramp.lon);
      AIRPORTS[id].runways.forEach((r, runway) => {
        for (const end of [0, 1] as const) {
          const path = taxiRoute(id, ramp.lat, ramp.lon, runway, end);
          const target = takeoffPosition(r, end);
          const [tx, ty] = toLayout(id, target.lat, target.lon);
          expect(path.slice(-2)).toEqual([tx, ty]);
          // The last leg joins the runway, so the graph really reached this end.
          expect(Math.hypot(path.at(-4)! - tx, path.at(-3)! - ty)).toBeLessThan(150);
          expect(Math.hypot(path[0] - x, path[1] - y)).toBeLessThan(30);
          expect(length(path)).toBeLessThan(6500);
          expect(length(path)).toBeGreaterThan(Math.hypot(tx - x, ty - y) * 0.95);
          for (let i = 0; i < path.length; i += 2) {
            expect(LAYOUTS[id]!.buildings.some((b) => insidePolygon(b.p, path[i], path[i + 1]))).toBe(false);
          }
        }
      });
    }
  });
  it('can be driven by both aircraft without leaving the pavement', () => {
    for (const id of IDS) {
      for (const cfg of Object.values(AIRCRAFT)) {
        const ramp = rampStart(id)!;
        const route = taxiRoute(id, ramp.lat, ramp.lon, 0, 0);
        const path: [number, number][] = [];
        for (let i = 0; i + 3 < route.length; i += 2) {
          const n = Math.max(1, Math.round(Math.hypot(route[i + 2] - route[i], route[i + 3] - route[i + 1]) / 4));
          for (let k = 0; k < n; k++) path.push([route[i] + ((route[i + 2] - route[i]) * k) / n, route[i + 1] + ((route[i + 3] - route[i + 1]) * k) / n]);
        }
        const f = new FlightModel(cfg, (lat, lon) => gradeTerrain(lat, lon, 0), hitsBuilding);
        f.spawn({ ...ramp, alt: gradeTerrain(ramp.lat, ramp.lon, 0) + FlightModel.restHeight(cfg), speed: 0 });
        let near = 0, worst = 0, seconds = 0;
        for (; seconds < 1500 && near < path.length - 10 && !f.crashed; seconds += 0.05) {
          const d = f.data();
          const [x, y] = toLayout(id, f.lat, f.lon);
          let best = Infinity, from = near;
          for (let i = from; i < Math.min(path.length, from + 15); i++) {
            const l = Math.hypot(path[i][0] - x, path[i][1] - y);
            if (l < best) [best, near] = [l, i];
          }
          worst = Math.max(worst, best);
          const errorTo = (metres: number) => {
            const at = path[Math.min(path.length - 1, near + Math.round(metres / 4))];
            return ((Math.atan2(at[0] - x, at[1] - y) * 180 / Math.PI - d.headingDeg + 540) % 360) - 180;
          };
          const error = errorTo(16 + d.groundSpeedKt * 0.4);
          // Slow down before a bend, as a pilot would.
          const speed = Math.max(Math.abs(error), Math.abs(errorTo(60))) > 12 ? 6 : 18;
          f.input.yaw = clamp(error / 12, -1, 1);
          f.input.throttle = clamp((speed - d.groundSpeedKt) * 0.08, 0, 0.4);
          f.input.brake = d.groundSpeedKt > speed + 1 ? 0.4 : 0;
          f.update(0.05);
        }
        expect([id, cfg.name, f.crashed, near >= path.length - 10]).toEqual([id, cfg.name, null, true]);
        // Square corners are cut, but always within the pavement around them.
        expect(worst).toBeLessThan(12);
      }
    }
  }, 30000);
  it('measures progress and names taxiways', () => {
    expect(routeProgress([0, 0, 100, 0, 100, 50], 40, 5)).toEqual({ left: 110, off: 5 });
    const { ref, p } = LAYOUTS.RCSS!.taxiways.find((t) => t.ref === 'CC')!;
    expect(taxiwayAt('RCSS', p[0], p[1])).not.toBe('');
    expect(ref).toBe('CC');
    expect(taxiwayAt('RCSS', 0, 5000)).toBe('');
  });
});

describe('buildings', () => {
  it('block their footprint up to their roof, and only that', () => {
    const b = LAYOUTS.RCTP!.buildings.find((x) => x.name === '第一航廈')!;
    const xs = b.p.filter((_, i) => i % 2 === 0), ys = b.p.filter((_, i) => i % 2 === 1);
    const { lat, lon } = layoutPosition('RCTP', xs.reduce((a, c) => a + c) / xs.length, ys.reduce((a, c) => a + c) / ys.length);
    const ground = gradeTerrain(lat, lon, 0);
    expect(hitsBuilding(lat, lon, ground + 5)).toBe(true);
    expect(hitsBuilding(lat, lon, ground + b.height + 5)).toBe(false);
  });
  it('leave ramps, taxiways and runways free', () => {
    for (const id of IDS) {
      const clear = (lat: number, lon: number) => expect(hitsBuilding(lat, lon, gradeTerrain(lat, lon, 0) + 2)).toBe(false);
      const ramp = rampStart(id)!;
      clear(ramp.lat, ramp.lon);
      for (const r of AIRPORTS[id].runways) clear(takeoffPosition(r, 0).lat, takeoffPosition(r, 0).lon);
      const { taxiways, buildings } = LAYOUTS[id]!;
      const blocked = taxiways.filter((t) => t.ref && buildings.some((b) => distanceToPath(t.p, b.p[0], b.p[1]) < 5));
      expect(blocked).toEqual([]);
    }
  });
  it('destroy an aircraft that taxis into them', () => {
    const cfg = AIRCRAFT.swallow;
    const wall = (_lat: number, lon: number) => lon > 30 / 6371000;
    const f = new FlightModel(cfg, () => 0, wall);
    f.spawn({ lat: 0, lon: 0, alt: FlightModel.restHeight(cfg), heading: Math.PI / 2, speed: 0 });
    f.input.throttle = 1;
    f.update(0.25);
    expect(f.crashed).toBeNull();
    for (let i = 0; i < 200 && !f.crashed; i++) f.update(0.1);
    expect(f.crashed).toBe('撞上建築物');
  });
});
