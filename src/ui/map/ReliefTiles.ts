import { clamp } from '../../game/physics/math';

const TILE = 256;
const MIN_LEVEL = 7;
/** About 35 m per pixel; the elevation data has little more to show. */
const MAX_LEVEL = 12;
const CACHE = 160;
const MAX_IN_FLIGHT = 4;

export type HeightTile = (level: number, x: number, y: number) => Promise<Float32Array>;

type Rgb = [number, number, number];
/** Height (m) and colour, from coast to summit. */
const TINTS: [number, Rgb][] = [
  [0, [63, 92, 66]], [100, [78, 104, 68]], [500, [104, 116, 72]], [1200, [130, 118, 82]], [2200, [150, 134, 108]], [3300, [205, 202, 196]],
];
const SEA: Rgb = [22, 52, 76];

export function tint(height: number): Rgb {
  if (height <= 0) return SEA;
  const i = TINTS.findIndex(([h]) => h >= height);
  if (i < 0) return TINTS[TINTS.length - 1][1];
  const [h0, a] = TINTS[Math.max(0, i - 1)], [h1, b] = TINTS[i];
  const t = h1 === h0 ? 0 : (height - h0) / (h1 - h0);
  return a.map((v, k) => v + (b[k] - v) * t) as Rgb;
}

/**
 * Raises small patches at sea level to land. Flat ground near the coast has many pixels at or below
 * zero that are not water. Patches cut by the tile's edge may continue there, so fewer of those go.
 */
export function fillPuddles(heights: Float32Array, size: number, cell: number): Float32Array {
  const out = heights.slice();
  const seen = new Uint8Array(size * size);
  const inside = 3e6 / cell ** 2, cut = 4e5 / cell ** 2;
  for (let start = 0; start < out.length; start++) {
    if (seen[start] || heights[start] > 0) continue;
    const patch = [start];
    seen[start] = 1;
    let edge = false;
    for (let i = 0; i < patch.length; i++) {
      const k = patch[i], x = k % size, y = (k - x) / size;
      edge ||= x === 0 || y === 0 || x === size - 1 || y === size - 1;
      for (const [next, ok] of [[k - 1, x > 0], [k + 1, x < size - 1], [k - size, y > 0], [k + size, y < size - 1]] as [number, boolean][]) {
        if (!ok || seen[next] || heights[next] > 0) continue;
        seen[next] = 1;
        patch.push(next);
      }
    }
    if (patch.length < (edge ? cut : inside)) for (const k of patch) out[k] = 1;
  }
  return out;
}

/** Shaded relief of one elevation tile. `cell` is the size of a pixel on the ground (m). */
export function shade(heights: Float32Array, size: number, cell: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = y * size + x;
      const h = heights[k];
      // Light from the north-west, as on printed maps. The first row and column look the other way.
      const dx = x ? h - heights[k - 1] : heights[k + 1] - h;
      const dy = y ? h - heights[k - size] : heights[k + size] - h;
      const light = h <= 0 ? 1 : clamp(1 + ((dx + dy) / cell) * 0.9, 0.5, 1.45);
      const [r, g, b] = tint(h);
      out[k * 4] = r * light;
      out[k * 4 + 1] = g * light;
      out[k * 4 + 2] = b * light;
      out[k * 4 + 3] = 255;
    }
  }
  return out;
}

/**
 * Background of the map, made from the simulator's own elevation data. Only tiles in view are
 * requested, and at most one is shaded per call, so flying stays smooth.
 */
export class ReliefTiles {
  /** Least recently used first; null marks a tile that failed. */
  private readonly ready = new Map<string, OffscreenCanvas | null>();
  private readonly busy = new Set<string>();
  private readonly waiting: { key: string; level: number; heights: Float32Array }[] = [];

  constructor(private readonly load: HeightTile) {}

  /** Draws the area around (cx, cy), in world units, centred on the current origin. Sizes in pixels. Returns false while parts are missing. */
  draw(ctx: CanvasRenderingContext2D, cx: number, cy: number, world: number, width: number, height: number, sharpness: number): boolean {
    this.shadeNext();
    const level = clamp(Math.round(Math.log2((world * sharpness) / TILE)), MIN_LEVEL, MAX_LEVEL);
    const n = 2 ** level, size = world / n;
    const x0 = Math.floor((cx - width / 2 / world) * n), x1 = Math.floor((cx + width / 2 / world) * n);
    const y0 = Math.floor((cy - height / 2 / world) * n), y1 = Math.floor((cy + height / 2 / world) * n);
    // Not the colour of the sea: nothing is known here yet.
    ctx.fillStyle = '#2b363b';
    let complete = true;
    ctx.fillRect(-width / 2, -height / 2, width, height);
    ctx.imageSmoothingEnabled = true;
    // A coarse picture of the whole view first, then detail from the middle outwards.
    const wanted: [level: number, x: number, y: number, distance: number][] = [];
    const k = 2 ** (level - MIN_LEVEL);
    for (let y = Math.floor(y0 / k); y <= Math.floor(y1 / k); y++) {
      for (let x = Math.floor(x0 / k); x <= Math.floor(x1 / k); x++) wanted.push([MIN_LEVEL, x, y, Math.hypot(x + 0.5 - cx * n / k, y + 0.5 - cy * n / k) - 1000]);
    }
    if (k > 1) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) wanted.push([level, x, y, Math.hypot(x + 0.5 - cx * n, y + 0.5 - cy * n)]);
    for (const [l, x, y] of wanted.sort((a, b) => a[3] - b[3])) this.request(l, x, y);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        let drawn = false;
        // Until a tile arrives, stretch the part of a coarser one that covers it.
        for (let up = 0; level - up >= MIN_LEVEL; up++) {
          const k = 2 ** up;
          const key = `${level - up}/${Math.floor(x / k)}/${Math.floor(y / k)}`;
          const image = this.ready.get(key);
          if (!image) continue;
          this.ready.delete(key);
          this.ready.set(key, image);
          const part = TILE / k;
          // Slightly larger than the tile, which hides hairlines between neighbours.
          ctx.drawImage(image, (x % k) * part, (y % k) * part, part, part, (x / n - cx) * world, (y / n - cy) * world, size + 0.6, size + 0.6);
          drawn = true;
          break;
        }
        complete &&= drawn;
      }
    }
    return complete;
  }

  private request(level: number, x: number, y: number) {
    const key = `${level}/${x}/${y}`;
    if (this.ready.has(key) || this.busy.has(key) || this.busy.size >= MAX_IN_FLIGHT) return;
    this.busy.add(key);
    this.load(level, x, y).then(
      (heights) => this.waiting.push({ key, level, heights }),
      () => {
        this.busy.delete(key);
        this.ready.set(key, null);
        // Try again later; the connection may be back.
        setTimeout(() => this.ready.get(key) === null && this.ready.delete(key), 15000);
      },
    );
  }

  private shadeNext() {
    const next = this.waiting.shift();
    if (!next) return;
    const { key, level, heights } = next;
    const canvas = new OffscreenCanvas(TILE, TILE);
    // 24 degrees north is close enough for the whole island.
    const cell = (40075017 * 0.9135) / (TILE * 2 ** level);
    canvas.getContext('2d')!.putImageData(new ImageData(shade(fillPuddles(heights, TILE, cell), TILE, cell), TILE, TILE), 0, 0);
    this.busy.delete(key);
    this.ready.set(key, canvas);
    if (this.ready.size > CACHE) this.ready.delete(this.ready.keys().next().value!);
  }
}
