import { Cartesian3, Color, NearFarScalar, PointPrimitiveCollection } from 'cesium';
import type { PointPrimitive, Scene } from 'cesium';
import { AIRPORTS, gradeTerrain, layoutPosition, localOffset, offsetPosition, runwayCoords } from '../../game/airport/airports';
import type { Airport, AirportId, Runway } from '../../game/airport/airports';
import { LAYOUTS, distanceToPath, insidePolygon } from '../../game/airport/layouts';
import { DEG, clamp, lerp } from '../../game/physics/math';

const WHITE = Color.fromCssColorString('#fff2cc');
const RED = Color.fromCssColorString('#ff3524');
const GREEN = Color.fromCssColorString('#3dff7a');
const BLUE = Color.fromCssColorString('#4a78ff');

/** PAPI unit angles (deg), from the unit nearest the runway outwards. */
export const PAPI_ANGLES = [3.5, 3.17, 2.83, 2.5];
/** Distance of the PAPI from the landing threshold (m). */
const PAPI_DISTANCE = 300;

interface PapiUnit {
  point: PointPrimitive;
  angle: number;
  lat: number;
  lon: number;
  alt: number;
  /** Heading of the approach (rad). */
  heading: number;
  white: boolean | null;
}

/** Positions along a path at even spacing, with the unit direction there. */
function* along(p: number[], spacing: number): Generator<[x: number, y: number, dx: number, dy: number]> {
  let next = spacing / 2;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const l = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
    if (!l) continue;
    const dx = (p[i + 2] - p[i]) / l, dy = (p[i + 3] - p[i + 1]) / l;
    for (; next < l; next += spacing) yield [p[i] + dx * next, p[i + 1] + dy * next, dx, dy];
    next -= l;
  }
}

/** Runway, approach, taxiway and slope lights, plus the lit taxi route. */
export class AirportLights {
  /** Shown at night and in poor visibility. */
  private readonly dark: PointPrimitiveCollection;
  private readonly papi: PointPrimitiveCollection;
  private readonly route: PointPrimitiveCollection;
  private readonly units: PapiUnit[] = [];

  constructor(scene: Scene) {
    this.dark = scene.primitives.add(new PointPrimitiveCollection());
    this.papi = scene.primitives.add(new PointPrimitiveCollection());
    this.route = scene.primitives.add(new PointPrimitiveCollection());
    for (const airport of Object.values(AIRPORTS)) {
      for (const r of airport.runways) this.addRunway(r);
      this.addTaxiways(airport);
    }
  }

  private add(to: PointPrimitiveCollection, lat: number, lon: number, alt: number, color: Color, size: number, range: number) {
    return to.add({
      position: Cartesian3.fromRadians(lon, lat, alt),
      color,
      pixelSize: size,
      scaleByDistance: new NearFarScalar(100, 1.2, range * 0.4, 0.35),
      translucencyByDistance: new NearFarScalar(range * 0.2, 1, range, 0),
    });
  }

  private addRunway(r: Runway) {
    const [a, b] = r.ends;
    const s = Math.sin(r.heading), c = Math.cos(r.heading);
    const position = (x: number, y: number) => ({
      ...offsetPosition(a.lat, a.lon, s * x + c * y, c * x - s * y),
      alt: lerp(a.elevation, b.elevation, clamp(x / r.length, 0, 1)) + 0.5,
    });
    const at = (x: number, y: number, color: Color, lift = 0) => {
      const p = position(x, y);
      this.add(this.dark, p.lat, p.lon, p.alt + lift, color, 5, 25000);
    };
    const half = r.width / 2 + 1.5;
    for (let x = 0; x <= r.length; x += 60) {
      at(x, half, WHITE);
      at(x, -half, WHITE);
    }
    for (let y = -half; y <= half; y += 4) {
      at(-2, y, GREEN);
      at(r.length + 2, y, RED);
    }
    for (let x = 30; x < r.length; x += 30) at(x, 0, WHITE);

    for (const end of [0, 1] as const) {
      // Axes of a pilot landing on this end: x along the runway from its end, y to the right.
      const map = (x: number, y: number): [number, number] => (end === 0 ? [x, y] : [r.length - x, -y]);
      // Approach lights: a bar every 30 m for 900 m, with a wide crossbar at 300 m.
      for (let x = 30; x <= 900; x += 30) {
        for (let y = -2; y <= 2; y += 1) at(...map(-x, y), WHITE, x / 300);
        if (x === 300) for (let y = -15; y <= 15; y += 2.5) if (Math.abs(y) > 2) at(...map(-x, y), WHITE, 1);
      }
      const heading = r.heading + (end === 0 ? 0 : Math.PI);
      PAPI_ANGLES.forEach((angle, i) => {
        const p = position(...map(r.ends[end].displaced + PAPI_DISTANCE, -(r.width / 2 + 15 + i * 9)));
        this.units.push({ point: this.add(this.papi, p.lat, p.lon, p.alt, WHITE, 9, 14000), angle, ...p, heading, white: null });
      });
    }
  }

  private addTaxiways({ id, runways }: Airport) {
    const layout = LAYOUTS[id];
    if (!layout) return;
    const place = (x: number, y: number, color: Color, size: number) => {
      const { lat, lon } = layoutPosition(id, x, y);
      const onRunway = runways.some((r) => {
        const [forward, across] = runwayCoords(r, lat, lon);
        return forward > -5 && forward < r.length + 5 && Math.abs(across) < r.width / 2 + 5;
      });
      if (!onRunway) this.add(this.dark, lat, lon, gradeTerrain(lat, lon, 0) + 0.35, color, size, 6000);
    };
    for (const { p } of layout.taxiways) {
      for (const [x, y] of along(p, 30)) place(x, y, GREEN, 3);
      for (const [x, y, dx, dy] of along(p, 50)) {
        for (const side of [-13, 13]) {
          const ex = x - dy * side, ey = y + dx * side;
          // No edge lights where another taxiway joins or on the open apron.
          if (layout.aprons.some((a) => insidePolygon(a, ex, ey))) continue;
          if (layout.taxiways.every((t) => distanceToPath(t.p, ex, ey) > 11.5)) place(ex, ey, BLUE, 3.5);
        }
      }
    }
  }

  /** Lights the taxi route in green; an empty path clears it. */
  setRoute(id: AirportId, path: number[]) {
    this.route.removeAll();
    for (const [x, y] of along(path, 12)) {
      const { lat, lon } = layoutPosition(id, x, y);
      this.add(this.route, lat, lon, gradeTerrain(lat, lon, 0) + 0.25, GREEN, 8, 5000);
    }
  }

  /** The PAPI colours depend on the angle from which each unit is seen. */
  update(dark: boolean, lat: number, lon: number, alt: number) {
    this.dark.show = dark;
    for (const u of this.units) {
      const [east, north] = localOffset(u.lat, u.lon, lat, lon);
      const distance = Math.hypot(east, north);
      // Only seen from the approach side.
      u.point.show = distance < 14000 && east * Math.sin(u.heading) + north * Math.cos(u.heading) < 0;
      if (!u.point.show) continue;
      // Small for an aircraft on the ground, where the lights are of no use; full size from about 40 m up.
      u.point.pixelSize = 3 + 6 * clamp((alt - u.alt - 8) / 30, 0, 1);
      const white = Math.atan2(alt - u.alt, distance) > u.angle * DEG;
      if (white === u.white) continue;
      u.white = white;
      u.point.color = white ? Color.WHITE : RED;
    }
  }
}
