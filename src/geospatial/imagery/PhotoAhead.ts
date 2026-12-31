import { clamp } from '../../game/physics/math';
import { mercatorTile } from '../terrain/TerrainSource';
import { FINEST_PHOTO, photoUrl } from './Orthophoto';

/** The photos start here; coarser pictures are few and load quickly anyway. */
const COARSEST = 14;
/** The service accepts few connections at a time, and the pictures already in view need most of them. */
const PARALLEL = 2;
const REMEMBERED = 6000;
const EARTH = 40075016;

/** Level at which one pixel of the photo is about one pixel on the screen. */
export function sharpLevel(lat: number, distance: number, pixelAngle: number): number {
  const wanted = Math.max(0.01, distance * pixelAngle);
  return clamp(Math.ceil(Math.log2((EARTH * Math.cos(lat)) / 256 / wanted)), COARSEST, FINEST_PHOTO);
}

/**
 * Photo tiles that the ground below the flight path will need soon, as level/y/x, nearest first.
 * Speeds in m/s, `height` above the ground in m, angles in radians.
 */
export function tilesAhead(lat: number, lon: number, north: number, east: number, height: number, pixelAngle: number): string[] {
  const speed = Math.hypot(north, east);
  // Slow aircraft need no help.
  if (speed < 25) return [];
  const h = Math.max(height, 40);
  // Ground this far ahead is seen steeply enough to show its detail.
  const level = sharpLevel(lat, h * 1.6, pixelAngle);
  const size = (EARTH * Math.cos(lat)) / 2 ** level;
  const found = new Set<string>();
  const start = h * 1.5, end = start + speed * 8, side = Math.min(h, 3 * size);
  for (let along = start; along <= end; along += size) {
    for (let across = -side; across <= side + 1; across += Math.max(size, side / 3)) {
      const n = (north * along + east * across) / speed, e = (east * along - north * across) / speed;
      const la = lat + n / 6371000, lo = lon + e / (6371000 * Math.cos(lat));
      for (const z of [level - 2, level - 1, level]) {
        if (z < COARSEST) continue;
        const [x, y] = mercatorTile(la, lo, z);
        found.add(`${z}/${Math.floor(y)}/${Math.floor(x)}`);
      }
    }
    if (found.size > 90) break;
  }
  return [...found];
}

/** Asks for photos a few seconds early. They wait in the browser's own cache, as the service allows. */
export class PhotoAhead {
  private queue: string[] = [];
  private busy = 0;
  private readonly asked = new Set<string>();
  private readonly abort = new AbortController();

  constructor(private readonly get: (url: string, signal: AbortSignal) => Promise<unknown> = async (url, signal) => {
    const response = await fetch(url, { signal, priority: 'low' } as RequestInit);
    await response.arrayBuffer();
  }) {}

  /** Replaces what is still waiting, so that a turn does not load the old direction. */
  want(tiles: string[]) {
    this.queue = tiles.filter((t) => !this.asked.has(t));
    this.next();
  }

  private next() {
    while (this.busy < PARALLEL && this.queue.length && !this.abort.signal.aborted) {
      const tile = this.queue.shift()!;
      this.asked.add(tile);
      if (this.asked.size > REMEMBERED) this.asked.delete(this.asked.values().next().value!);
      this.busy++;
      // A missing picture is no problem: the globe asks again when it needs it.
      this.get(photoUrl(tile), this.abort.signal).catch(() => undefined).finally(() => {
        this.busy--;
        this.next();
      });
    }
  }

  destroy() {
    this.abort.abort();
  }
}
