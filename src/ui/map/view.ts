import { DEG, clamp } from '../../game/physics/math';

/** Web Mercator, with the whole world as 0..1 in x (east) and y (south). */
export interface MapView {
  x: number;
  y: number;
  /** As in web maps: the world is 256 * 2^zoom pixels wide. */
  zoom: number;
}

export const MIN_ZOOM = 6.8, MAX_ZOOM = 16;
const EARTH_CIRCUMFERENCE = 40075017;

/** Positions are in radians. */
export const toWorld = (lat: number, lon: number): [number, number] => [
  (lon + Math.PI) / (2 * Math.PI),
  (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2,
];
export const toPosition = (x: number, y: number) => ({
  lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y))), lon: x * 2 * Math.PI - Math.PI,
});

const [WEST, NORTH] = toWorld(26.8 * DEG, 117.8 * DEG);
const [EAST, SOUTH] = toWorld(21.2 * DEG, 123 * DEG);

export const worldSize = (zoom: number) => 256 * 2 ** zoom;

/** Keeps the view over Taiwan and its islands. */
export const limit = (v: MapView): MapView => ({
  x: clamp(v.x, WEST, EAST), y: clamp(v.y, NORTH, SOUTH), zoom: clamp(v.zoom, MIN_ZOOM, MAX_ZOOM),
});

/** Pixels from the middle of the map. */
export function project(v: MapView, lat: number, lon: number): [number, number] {
  const [x, y] = toWorld(lat, lon);
  const s = worldSize(v.zoom);
  return [(x - v.x) * s, (y - v.y) * s];
}

/** Moves the map with the pointer. */
export function pan(v: MapView, dx: number, dy: number): MapView {
  const s = worldSize(v.zoom);
  return limit({ ...v, x: v.x - dx / s, y: v.y - dy / s });
}

/** Changes the zoom and keeps the place at (px, py), measured from the middle, where it is. */
export function zoomAt(v: MapView, change: number, px = 0, py = 0): MapView {
  const zoom = clamp(v.zoom + change, MIN_ZOOM, MAX_ZOOM);
  const k = 1 / worldSize(v.zoom) - 1 / worldSize(zoom);
  return limit({ x: v.x + px * k, y: v.y + py * k, zoom });
}

export function metresPerPixel(v: MapView): number {
  return (EARTH_CIRCUMFERENCE * Math.cos(toPosition(v.x, v.y).lat)) / worldSize(v.zoom);
}

/** All of Taiwan in a map of this size. */
export function wholeIsland(width: number, height: number): MapView {
  const [x0, y0] = toWorld(25.4 * DEG, 119.9 * DEG);
  const [x1, y1] = toWorld(21.8 * DEG, 122.1 * DEG);
  const zoom = Math.log2(Math.min(width / (x1 - x0), height / (y1 - y0)) / 256);
  return limit({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, zoom });
}

/** Longest round distance that fits in `room` pixels, for the scale bar. */
export function scaleBar(perPixel: number, room: number): { metres: number; pixels: number } {
  const most = perPixel * room;
  const base = 10 ** Math.floor(Math.log10(most));
  const metres = [5, 2, 1].map((k) => k * base).find((m) => m <= most)!;
  return { metres, pixels: metres / perPixel };
}
