import { Event, Rectangle, WebMercatorTilingScheme } from 'cesium';
import type { ImageryProvider } from 'cesium';
import type { Airport, Runway } from '../../game/airport/airports';
import { mercatorTile } from '../terrain/TerrainSource';

const TILE = 256;
const EARTH_RADIUS = 6371000;
const PAINT = 'rgba(238,238,232,0.94)';

/** Draws one runway in metres: x along from the first end, y to the right of the centreline. */
function paintRunway(ctx: CanvasRenderingContext2D, r: Runway, metresPerPixel: number) {
  const { length: len, width: w } = r;
  const half = w / 2;
  ctx.fillStyle = '#5a5c5c';
  ctx.fillRect(-60, -half - 7.5, len + 120, w + 15);
  ctx.fillStyle = '#3c3e41';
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
 * Draws runway surfaces and markings as map tiles. Draping them on the globe keeps
 * them glued to the terrain at every level of detail, with no depth fighting.
 */
export function createRunwayImagery(airport: Airport): ImageryProvider {
  const points = airport.runways.flatMap((r) => r.ends);
  const pad = 200 / EARTH_RADIUS;
  const rectangle = new Rectangle(
    Math.min(...points.map((p) => p.lon)) - pad, Math.min(...points.map((p) => p.lat)) - pad,
    Math.max(...points.map((p) => p.lon)) + pad, Math.max(...points.map((p) => p.lat)) + pad,
  );

  const requestImage = (x: number, y: number, level: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE;
    const ctx = canvas.getContext('2d')!;
    for (const r of airport.runways) {
      const origin = r.ends[0];
      const [ox, oy] = mercatorTile(origin.lat, origin.lon, level);
      // Web Mercator is conformal, so one scale fits both directions.
      const midLat = (origin.lat + r.ends[1].lat) / 2;
      const scale = (TILE * 2 ** level) / (2 * Math.PI * EARTH_RADIUS * Math.cos(midLat));
      const s = Math.sin(r.heading) * scale, c = Math.cos(r.heading) * scale;
      ctx.setTransform(s, -c, c, s, (ox - x) * TILE, (oy - y) * TILE);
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
