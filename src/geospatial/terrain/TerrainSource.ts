import { Credit, CustomHeightmapTerrainProvider, WebMercatorTilingScheme } from 'cesium';
import { gradeTerrain, touchesGraded } from '../../game/airport/airports';
import { clamp } from '../../game/physics/math';

const URL_BASE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const TILE = 256;
/** Highest source level: about 17 m per pixel over Taiwan, finer than the data itself. */
const MAX_SOURCE_LEVEL = 13;
/** Each source tile feeds 4 x 4 Cesium tiles, which cuts requests by 16. */
const LEVELS_PER_SOURCE = 2;
/** Coarse level (about 280 m per pixel) used by the cockpit maps. */
const MAP_LEVEL = 9;
const POSTS = 65;
const MAX_IN_FLIGHT = 24;
const CACHE_TILES = 220;

/** Terrarium PNG encoding: height = R * 256 + G + B / 256 - 32768. */
export const decodeTerrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

/**
 * Removes spikes from lowland: the source has isolated pixels (radar noise, tall structures)
 * up to 80 m above flat fields. A point counts as one when it stands well above the median of
 * the ring around it. Hills are wider than the ring, and high ground is left alone.
 */
export function removeSpikes(heights: Float32Array, size: number, radius: number): void {
  const source = heights.slice();
  const ring = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * 2 * Math.PI;
    return [Math.round(radius * Math.cos(a)), Math.round(radius * Math.sin(a))];
  });
  const at = (x: number, y: number) => source[clamp(y, 0, size - 1) * size + clamp(x, 0, size - 1)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const h = at(x, y);
      // Cheap test first: most points are close to their neighbours.
      if (h < 12 || (h - at(x - radius, y) < 10 && h - at(x + radius, y) < 10)) continue;
      const sorted = ring.map(([dx, dy]) => at(x + dx, y + dy)).sort((a, b) => a - b);
      const median = (sorted[5] + sorted[6]) / 2;
      if (median < 50 && h - median > 10) heights[y * size + x] = median;
    }
  }
}

/** Web Mercator tile coordinates (fractional) of a position in radians. */
export function mercatorTile(lat: number, lon: number, level: number): [number, number] {
  const n = 2 ** level;
  return [
    ((lon + Math.PI) / (2 * Math.PI)) * n,
    ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n,
  ];
}

const latitudeOfTile = (y: number, level: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** level)));
const longitudeOfTile = (x: number, level: number) => (x / 2 ** level) * 2 * Math.PI - Math.PI;

function bilinear(tile: Float32Array, px: number, py: number): number {
  const x = clamp(px - 0.5, 0, TILE - 1);
  const y = clamp(py - 0.5, 0, TILE - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, TILE - 1), y1 = Math.min(y0 + 1, TILE - 1);
  const fx = x - x0, fy = y - y0;
  const top = tile[y0 * TILE + x0] * (1 - fx) + tile[y0 * TILE + x1] * fx;
  const bottom = tile[y1 * TILE + x0] * (1 - fx) + tile[y1 * TILE + x1] * fx;
  return top * (1 - fy) + bottom * fy;
}

/**
 * Streams real elevation for both the rendered globe and the physics ground,
 * so the wheels touch the same surface the player sees.
 */
export class TerrainSource {
  private readonly pending = new Map<string, Promise<Float32Array | null>>();
  /** Decoded tiles in least-recently-used order. */
  private readonly decoded = new Map<string, Float32Array>();
  failures = 0;

  readonly provider = new CustomHeightmapTerrainProvider({
    width: POSTS,
    height: POSTS,
    tilingScheme: new WebMercatorTilingScheme(),
    credit: new Credit('地形：Terrain Tiles (Mapzen / AWS), SRTM & GMTED2010 courtesy of the U.S. Geological Survey, ETOPO1 NOAA', true),
    callback: (x, y, level) => this.heightmap(x, y, level) as Promise<Float32Array>,
  });

  /** Height above sea level (m); 0 where nothing has loaded yet. */
  heightAt = (lat: number, lon: number): number => {
    let natural = 0;
    for (let level = MAX_SOURCE_LEVEL; level >= 0; level--) {
      const [x, y] = mercatorTile(lat, lon, level);
      const tile = this.decoded.get(`${level}/${Math.floor(x)}/${Math.floor(y)}`);
      if (tile) {
        natural = bilinear(tile, (x % 1) * TILE, (y % 1) * TILE);
        break;
      }
    }
    return gradeTerrain(lat, lon, natural);
  };

  /** Coarse height for maps; NaN where no data has loaded, so maps can leave it blank. */
  mapHeightAt = (lat: number, lon: number): number => {
    const [x, y] = mercatorTile(lat, lon, MAP_LEVEL);
    const tile = this.decoded.get(`${MAP_LEVEL}/${Math.floor(x)}/${Math.floor(y)}`);
    return tile ? bilinear(tile, (x % 1) * TILE, (y % 1) * TILE) : NaN;
  };

  /** One tile for the map. Not kept here, so that browsing the map never pushes out the ground being flown over. */
  mapTile(level: number, x: number, y: number): Promise<Float32Array> {
    const key = `${level}/${x}/${y}`;
    const ready = this.decoded.get(key);
    return ready ? Promise.resolve(ready) : this.fetchTile(key);
  }

  private around(level: number, lat: number, lon: number): Promise<unknown> {
    const [x, y] = mercatorTile(lat, lon, level).map(Math.floor);
    const jobs: Promise<unknown>[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) jobs.push(this.load(level, x + dx, y + dy));
    return Promise.all(jobs);
  }

  /** Loads full detail around a position for the physics ground, and coarse data for the cockpit maps. */
  async prime(lat: number, lon: number): Promise<void> {
    void this.around(MAP_LEVEL, lat, lon);
    await this.around(MAX_SOURCE_LEVEL, lat, lon);
  }

  private load(level: number, x: number, y: number): Promise<Float32Array | null> {
    const key = `${level}/${x}/${y}`;
    const ready = this.decoded.get(key);
    if (ready) {
      this.decoded.delete(key);
      this.decoded.set(key, ready);
      return Promise.resolve(ready);
    }
    let job = this.pending.get(key);
    if (!job) {
      job = this.fetchTile(key)
        // One lost connection would otherwise flatten the hills there.
        .catch(() => new Promise((resolve) => setTimeout(resolve, 1500)).then(() => this.fetchTile(key)))
        .then((tile) => {
          this.decoded.set(key, tile);
          if (this.decoded.size > CACHE_TILES) this.decoded.delete(this.decoded.keys().next().value!);
          return tile;
        })
        .catch((error: unknown) => {
          this.failures++;
          console.warn(`Terrain tile ${key} failed`, error);
          return null;
        })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, job);
    }
    return job;
  }

  private async fetchTile(key: string): Promise<Float32Array> {
    const response = await fetch(`${URL_BASE}/${key}.png`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bitmap = await createImageBitmap(await response.blob(), {
      colorSpaceConversion: 'none', premultiplyAlpha: 'none',
    });
    const ctx = new OffscreenCanvas(TILE, TILE).getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const { data } = ctx.getImageData(0, 0, TILE, TILE);
    const heights = new Float32Array(TILE * TILE);
    for (let i = 0; i < heights.length; i++) {
      // The source includes the sea floor; the simulator shows the sea surface.
      heights[i] = Math.max(0, decodeTerrarium(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));
    }
    const level = Number(key.split('/')[0]);
    // About 60 m on the ground at every level.
    if (level >= 11) removeSpikes(heights, TILE, 2 ** (level - 11));
    return heights;
  }

  /** Returns undefined when busy; Cesium then retries later. */
  private heightmap(x: number, y: number, level: number): Promise<Float32Array> | undefined {
    const source = Math.min(MAX_SOURCE_LEVEL, Math.max(0, level - LEVELS_PER_SOURCE));
    const scale = 2 ** (source - level);
    const sx = Math.floor(x * scale), sy = Math.floor(y * scale);
    const key = `${source}/${sx}/${sy}`;
    if (!this.decoded.has(key) && !this.pending.has(key) && this.pending.size >= MAX_IN_FLIGHT) return undefined;

    return this.load(source, sx, sy).then((tile) => {
      const out = new Float32Array(POSTS * POSTS);
      if (!tile) return out;
      const lons = new Float64Array(POSTS), lats = new Float64Array(POSTS);
      for (let i = 0; i < POSTS; i++) {
        lons[i] = longitudeOfTile(x + i / (POSTS - 1), level);
        lats[i] = latitudeOfTile(y + i / (POSTS - 1), level);
      }
      const graded = touchesGraded(lons[0], lats[POSTS - 1], lons[POSTS - 1], lats[0]);
      for (let j = 0; j < POSTS; j++) {
        const py = ((y + j / (POSTS - 1)) * scale - sy) * TILE;
        for (let i = 0; i < POSTS; i++) {
          const px = ((x + i / (POSTS - 1)) * scale - sx) * TILE;
          const h = bilinear(tile, px, py);
          out[j * POSTS + i] = graded ? gradeTerrain(lats[j], lons[i], h) : h;
        }
      }
      return out;
    });
  }
}
