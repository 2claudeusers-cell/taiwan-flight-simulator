import { Event, Rectangle, WebMercatorTilingScheme } from 'cesium';
import type { ImageryProvider } from 'cesium';
import { layoutPosition } from '../../game/airport/airports';
import type { Airport, Runway } from '../../game/airport/airports';
import { LAYOUTS } from '../../game/airport/layouts';
import { DEG } from '../../game/physics/math';
import { mercatorTile } from '../terrain/TerrainSource';
import { createLayoutPainter } from './layoutPaint';
import type { Bounds } from './layoutPaint';

const TILE = 256;
const EARTH_RADIUS = 6371000;
const PAINT = 'rgba(238,238,232,0.94)';

let grass: HTMLCanvasElement | null = null;
function grassTexture() {
  if (!grass) {
    grass = document.createElement('canvas');
    grass.width = grass.height = 128;
    const ctx = grass.getContext('2d')!;
    for (let i = 0; i < 128; i++) {
      for (let j = 0; j < 128; j++) {
        const n = Math.random() * 16;
        ctx.fillStyle = `rgb(${82 + n},${89 + n},${64 + n * 0.7})`;
        ctx.fillRect(i, j, 1, 1);
      }
    }
  }
  return grass;
}

/** Generic grass strip where the source imagery is pixelated. It is not real ground cover. */
let grassPattern: CanvasPattern | null = null;
function grassFill() {
  if (!grassPattern) {
    grassPattern = document.createElement('canvas').getContext('2d')!.createPattern(grassTexture(), 'repeat')!;
    grassPattern.setTransform(new DOMMatrix().scale(0.4));
  }
  return grassPattern;
}

function paintGrass(ctx: CanvasRenderingContext2D, r: Runway) {
  const pattern = grassFill();
  ctx.fillStyle = pattern;
  // Overlapping layers soften the outer edge.
  for (const [margin, alpha] of [[150, 0.35], [125, 0.5], [100, 0.7], [80, 1]]) {
    ctx.globalAlpha = alpha;
    ctx.fillRect(-margin, -r.width / 2 - margin, r.length + margin * 2, r.width + margin * 2);
  }
  ctx.globalAlpha = 1;
}

/** Draws one runway in metres: x along from the first end, y to the right of the centreline. */
function paintRunway(ctx: CanvasRenderingContext2D, r: Runway, metresPerPixel: number) {
  const { length: len, width: w } = r;
  const half = w / 2;
  ctx.fillStyle = '#7a7a77';
  ctx.fillRect(-60, -half - 7.5, len + 120, w + 15);
  ctx.fillStyle = '#5a5b5e';
  ctx.fillRect(0, -half, len, w);
  // Slab joints and rubber, visible from the ground only.
  if (metresPerPixel < 1) {
    ctx.fillStyle = 'rgba(0,0,0,0.10)';
    for (let x = 0; x < len; x += 60) ctx.fillRect(x, -half, 0.25, w);
    for (let y = -half + 7.5; y < half; y += 7.5) ctx.fillRect(0, y, len, 0.15);
  }
  for (const side of [0, 1]) {
    const start = r.ends[side].displaced + 250;
    const x = side === 0 ? start : len - start - 650;
    const g = ctx.createLinearGradient(x, 0, x + 650, 0);
    g.addColorStop(0, 'rgba(14,14,16,0)');
    g.addColorStop(0.35, 'rgba(14,14,16,0.45)');
    g.addColorStop(1, 'rgba(14,14,16,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, -7, 650, 4.5);
    ctx.fillRect(x, 2.5, 650, 4.5);
  }

  ctx.fillStyle = PAINT;
  ctx.fillRect(0, -half + 0.6, len, 0.9);
  ctx.fillRect(0, half - 1.5, len, 0.9);
  const first = r.ends[0].displaced + 78;
  const last = len - r.ends[1].displaced - 78;
  for (let x = first; x + 30 <= last; x += 50) ctx.fillRect(x, -0.45, 30, 0.9);

  for (const side of [0, 1]) {
    ctx.save();
    // Mirror into the frame of a pilot landing on this end.
    if (side === 1) {
      ctx.translate(len, 0);
      ctx.rotate(Math.PI);
    }
    const end = r.ends[side];
    const t = end.displaced;
    if (t > 0) {
      ctx.fillRect(t - 3, -half + 1.5, 3, w - 3);
      for (let x = 20; x + 30 < t; x += 50) {
        ctx.fillRect(x, -0.45, 20, 0.9);
        ctx.beginPath();
        ctx.moveTo(x + 30, 0);
        ctx.lineTo(x + 19, -3);
        ctx.lineTo(x + 19, 3);
        ctx.fill();
      }
    }
    const stripes = w > 50 ? 8 : 6;
    const pitch = (half - 3 - 1.8) / stripes;
    for (let i = 0; i < stripes; i++) {
      const y = 1.8 + i * pitch;
      ctx.fillRect(t + 6, y, 30, pitch * 0.55);
      ctx.fillRect(t + 6, -y - pitch * 0.55, 30, pitch * 0.55);
    }
    // Designator, upright for the approaching pilot.
    const [, number, letter] = /^(\d+)([LRC]?)$/.exec(end.name)!;
    ctx.save();
    ctx.translate(t + 57, 0);
    ctx.rotate(Math.PI / 2);
    ctx.scale(0.2, 0.2);
    ctx.font = 'bold 88px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(number, 0, letter ? -40 : 0);
    if (letter) ctx.fillText(letter, 0, 45);
    ctx.restore();

    ctx.fillRect(t + 400, 7, 50, 9);
    ctx.fillRect(t + 400, -16, 50, 9);
    for (const [at, bars] of [[150, 3], [300, 2], [600, 2], [750, 1], [900, 1]]) {
      for (let i = 0; i < bars; i++) {
        ctx.fillRect(t + at, 9 + i * 3, 22.5, 1.8);
        ctx.fillRect(t + at, -10.8 - i * 3, 22.5, 1.8);
      }
    }
    ctx.restore();
  }
}

/**
 * Draws runways, taxiways, aprons and their markings as map tiles. Draping them on the globe keeps
 * them glued to the terrain at every level of detail, with no depth fighting.
 */
export function createRunwayImagery(airport: Airport): ImageryProvider {
  const layout = createLayoutPainter(airport.id, grassFill);
  const points: { lat: number; lon: number }[] = airport.runways.flatMap((r) => r.ends);
  if (layout) {
    const { west, south, east, north } = layout.extent;
    points.push(layoutPosition(airport.id, west, south), layoutPosition(airport.id, east, north));
  }
  const pad = 200 / EARTH_RADIUS;
  const rectangle = new Rectangle(
    Math.min(...points.map((p) => p.lon)) - pad, Math.min(...points.map((p) => p.lat)) - pad,
    Math.max(...points.map((p) => p.lon)) + pad, Math.max(...points.map((p) => p.lat)) + pad,
  );

  const requestImage = (x: number, y: number, level: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE;
    const ctx = canvas.getContext('2d')!;
    const setFrame = (lat: number, lon: number, midLat: number, heading: number) => {
      const [ox, oy] = mercatorTile(lat, lon, level);
      // Web Mercator is conformal, so one scale fits both directions.
      const scale = (TILE * 2 ** level) / (2 * Math.PI * EARTH_RADIUS * Math.cos(midLat));
      const s = Math.sin(heading) * scale, c = Math.cos(heading) * scale;
      ctx.setTransform(s, -c, c, s, (ox - x) * TILE, (oy - y) * TILE);
      return { scale, left: (ox - x) * TILE, top: (oy - y) * TILE };
    };
    if (airport.imageryMasked) {
      for (const r of airport.runways) {
        setFrame(r.ends[0].lat, r.ends[0].lon, (r.ends[0].lat + r.ends[1].lat) / 2, r.heading);
        paintGrass(ctx, r);
      }
    }
    if (layout) {
      const [lat, lon] = LAYOUTS[airport.id]!.origin.map((v) => v * DEG);
      const { scale, left, top } = setFrame(lat, lon, lat, 0);
      const view: Bounds = { west: -left / scale, east: (TILE - left) / scale, north: top / scale, south: (top - TILE) / scale };
      // Layouts use x east, y north.
      ctx.setTransform(scale, 0, 0, -scale, left, top);
      layout.paint(ctx, view, 1 / scale);
    }
    for (const r of airport.runways) {
      const origin = r.ends[0];
      const { scale } = setFrame(origin.lat, origin.lon, (origin.lat + r.ends[1].lat) / 2, r.heading);
      paintRunway(ctx, r, 1 / scale);
    }
    return Promise.resolve(canvas);
  };

  // Cesium accepts any object with this shape; its class type cannot be extended cleanly.
  return {
    rectangle,
    tileWidth: TILE,
    tileHeight: TILE,
    minimumLevel: 12,
    maximumLevel: 21,
    tilingScheme: new WebMercatorTilingScheme(),
    tileDiscardPolicy: undefined,
    errorEvent: new Event(),
    credit: undefined,
    proxy: undefined,
    hasAlphaChannel: true,
    getTileCredits: () => [],
    requestImage,
    pickFeatures: () => undefined,
  } as unknown as ImageryProvider;
}
