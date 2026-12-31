import { DEG, clamp, lerp, smoothstep } from '../physics/math';
import TAIPEI from './taipei.json';

const EARTH_RADIUS = 6371000;
/** The street level ground fades into the raw terrain over this distance (m). */
const FADE = 400;

const { west, south, step, cols, rows, heights } = TAIPEI.ground;
const LAT0 = TAIPEI.origin[0] * DEG, LON0 = TAIPEI.origin[1] * DEG;
const EAST_SCALE = Math.cos(LAT0) * EARTH_RADIUS;
const EAST = west + (cols - 1) * step, NORTH = south + (rows - 1) * step;

/** Position in the city's local metres (x east, y north). */
export const toCity = (lat: number, lon: number): [number, number] => [(lon - LON0) * EAST_SCALE, (lat - LAT0) * EARTH_RADIUS];
export const fromCity = (x: number, y: number) => ({ lat: LAT0 + y / EARTH_RADIUS, lon: LON0 + x / EAST_SCALE });

/** True if a box (radians) could be affected by the city ground. */
export function touchesCity(w: number, s: number, e: number, n: number): boolean {
  const [x0, y0] = toCity(s, w), [x1, y1] = toCity(n, e);
  return x0 < EAST && x1 > west && y0 < NORTH && y1 > south;
}

/**
 * Street level under central Taipei. Global elevation data contains the roofs of dense districts,
 * which would leave buildings standing on bumps; scripts/import-city.mjs prepares this grid.
 */
export function cityGround(lat: number, lon: number, natural: number): number {
  const [x, y] = toCity(lat, lon);
  const edge = Math.min(x - west, EAST - x, y - south, NORTH - y);
  if (edge <= 0) return natural;
  const u = (x - west) / step, v = (y - south) / step;
  const c = clamp(Math.floor(u), 0, cols - 2), r = clamp(Math.floor(v), 0, rows - 2);
  const i = r * cols + c;
  const h = lerp(lerp(heights[i], heights[i + 1], u - c), lerp(heights[i + cols], heights[i + cols + 1], u - c), v - r) / 10;
  return lerp(natural, h, smoothstep(0, FADE, edge));
}
