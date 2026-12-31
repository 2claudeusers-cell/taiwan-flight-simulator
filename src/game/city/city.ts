import { gradeTerrain } from '../airport/airports';
import { insidePolygon } from '../airport/layouts';
import type { ObstacleTest } from '../airport/obstacles';
import { toCity } from './ground';
import { TIERS } from './landmarks';
import TAIPEI from './taipei.json';

export const enum Kind { House = 1, Apartments, Office, Public, Industrial }

/** One building or building part, as a vertical prism. Derived from OpenStreetMap (ODbL). */
export interface Solid {
  /** Outline in city metres, counter-clockwise: x, y, x, y... */
  p: number[];
  /** Metres above the street. */
  top: number;
  bottom: number;
  kind: Kind;
  /** True where OpenStreetMap has neither a height nor a number of floors. */
  estimated: boolean;
  /** 0..63, the same for all parts of one building; picks colours. */
  seed: number;
}

/** Reads the format written by scripts/import-city.mjs. */
export function decodeCity(buffer: ArrayBuffer): Solid[] {
  const data = new Int16Array(buffer);
  const out: Solid[] = [];
  for (let i = 0; i < data.length;) {
    const corners = data[i], flags = data[i + 3];
    const p = Array.from(data.subarray(i + 4, i + 4 + corners * 2), (v) => v * TAIPEI.unit);
    out.push({ p, top: data[i + 1] / 10, bottom: data[i + 2] / 10, kind: flags & 7, estimated: (flags & 8) > 0, seed: flags >> 4 });
    i += 4 + corners * 2;
  }
  return out;
}

const CELL = 60;
const key = (cx: number, cy: number) => cx * 4096 + cy;

interface Obstacle { p: number[]; bottom: number; top: number }

/** Finds the building at a point without looking at the other thirty thousand. */
export class CityObstacles {
  private readonly cells = new Map<number, Obstacle[]>();
  /** No obstacle is higher than this above the street. */
  readonly ceiling: number;

  constructor(solids: Solid[]) {
    const all: Obstacle[] = [...solids, ...TIERS.map((t) => ({ p: t.wide, bottom: t.z0, top: t.z1 }))];
    this.ceiling = all.reduce((m, o) => Math.max(m, o.top), 0);
    for (const o of all) {
      let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let i = 0; i < o.p.length; i += 2) {
        x0 = Math.min(x0, o.p[i]); x1 = Math.max(x1, o.p[i]);
        y0 = Math.min(y0, o.p[i + 1]); y1 = Math.max(y1, o.p[i + 1]);
      }
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
          const k = key(cx, cy), list = this.cells.get(k);
          if (list) list.push(o);
          else this.cells.set(k, [o]);
        }
      }
    }
  }

  readonly hits: ObstacleTest = (lat, lon, alt) => {
    const [x, y] = toCity(lat, lon);
    const list = this.cells.get(key(Math.floor(x / CELL), Math.floor(y / CELL)));
    if (!list) return false;
    const height = alt - gradeTerrain(lat, lon, 0);
    return list.some((o) => height > o.bottom && height < o.top && insidePolygon(o.p, x, y));
  };
}

/** Loads the buildings when the player comes near the city, so other flights do not pay for them. */
export class City {
  solids: Solid[] | null = null;
  obstacles: CityObstacles | null = null;
  failed = false;
  private started = false;

  /** Metres from the edge of the mapped district; 0 inside. */
  static distance(lat: number, lon: number): number {
    const [x, y] = toCity(lat, lon);
    return Math.hypot(Math.max(0, Math.abs(x) - 3300), Math.max(0, Math.abs(y) - 2800));
  }

  approach(lat: number, lon: number) {
    if (this.started || City.distance(lat, lon) > 45000) return;
    this.started = true;
    fetch(`${import.meta.env.BASE_URL}data/taipei-buildings.bin`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        this.solids = decodeCity(await response.arrayBuffer());
        this.obstacles = new CityObstacles(this.solids);
      })
      .catch((error: unknown) => {
        this.failed = true;
        console.warn('City buildings failed to load', error);
      });
  }

  readonly hits: ObstacleTest = (lat, lon, alt) => this.obstacles?.hits(lat, lon, alt) ?? false;
}
