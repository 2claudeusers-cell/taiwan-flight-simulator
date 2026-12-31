/** Electronic cockpit displays, drawn on canvases that are used as textures. */
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import { drawPfd, PFD_HEIGHT, PFD_WIDTH } from '../../../ui/hud/drawPfd';
import { AIRPORTS, localOffset, offsetPosition } from '../../airport/airports';
import { DEG, clamp } from '../../physics/math';
import type { AircraftConfig } from '../config';
import type { CockpitFrame } from './types';

const FONT = 'Bahnschrift, "Segoe UI", sans-serif';
const WHITE = '#f1f5f6';
const CYAN = '#5fd4e8';
const MAGENTA = '#f06bd6';
const GREEN = '#58d68d';
const AMBER = '#ffb52e';
const RED = '#ff4b3e';
const NM = 1852;

/** A screen that redraws only as often as its content needs. */
export class Display {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private wait = 0;

  constructor(
    width: number, height: number, pixelsWide: number, pixelsHigh: number,
    private readonly hz: number, private readonly draw: (ctx: CanvasRenderingContext2D, f: CockpitFrame) => void,
    resolution = 2.5,
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = pixelsWide * resolution;
    canvas.height = pixelsHigh * resolution;
    // Kept in main memory: copying a GPU-drawn canvas into a texture stalls the graphics pipeline.
    this.ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    this.ctx.scale(resolution, resolution);
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 16;
    this.mesh = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ map: this.texture, toneMapped: false }));
  }

  /** A second screen showing the same picture, e.g. for the co-pilot. */
  repeat(): Mesh {
    return new Mesh(this.mesh.geometry, this.mesh.material);
  }

  /** Redraws if due. Returns true when it did, so callers can spread the work over frames. */
  update(f: CockpitFrame, allowed = true): boolean {
    this.wait -= f.dt;
    if (this.wait > 0 || !allowed) return false;
    this.wait = 1 / this.hz;
    this.ctx.save();
    this.draw(this.ctx, f);
    this.ctx.restore();
    this.texture.needsUpdate = true;
    // Screens dim at night so they do not dazzle.
    this.mesh.material.color.setScalar(1 - 0.35 * f.night);
    return true;
  }
}

const GRID = 64;
const ROWS_PER_UPDATE = 6;

/** Terrain picture sampled from the simulator's own elevation data. North is up. */
class TerrainPicture {
  readonly canvas = document.createElement('canvas');
  lat = 0;
  lon = 0;
  private ready = false;
  private readonly image: ImageData;
  private readonly heights = new Float32Array(GRID * GRID);
  private row = GRID;
  private next = { lat: 0, lon: 0 };

  constructor(private readonly span: number) {
    this.canvas.width = this.canvas.height = GRID;
    this.image = new ImageData(GRID, GRID);
  }

  /** Samples a few rows per call, so no single frame pays for the whole map. */
  update({ data, ground }: CockpitFrame) {
    if (this.row >= GRID) {
      this.row = 0;
      this.next = { lat: data.lat, lon: data.lon };
    }
    const cell = this.span / GRID;
    const rows = this.ready ? ROWS_PER_UPDATE : GRID;
    for (let n = 0; n < rows && this.row < GRID; n++, this.row++) {
      const north = (GRID / 2 - this.row - 0.5) * cell;
      for (let i = 0; i < GRID; i++) {
        const p = offsetPosition(this.next.lat, this.next.lon, (i + 0.5 - GRID / 2) * cell, north);
        this.heights[this.row * GRID + i] = ground(p.lat, p.lon);
      }
    }
    if (this.row >= GRID) this.paint(cell);
  }

  private paint(cell: number) {
    const { heights: h, image } = this;
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const k = j * GRID + i;
        const v = h[k];
        // Light from the north-west, as on printed maps.
        const slope = (v - h[Math.max(0, j - 1) * GRID + Math.max(0, i - 1)]) / cell;
        const light = Number.isNaN(slope) ? 1 : clamp(1 + slope * 2.2, 0.55, 1.5);
        const t = clamp(v / 2500, 0, 1);
        const [r, g, b] = Number.isNaN(v) ? [5, 9, 12] : v <= 0.5 ? [14, 48, 78] : [(38 + 105 * t) * light, (74 + 26 * t) * light, (42 + 28 * t) * light];
        image.data.set([r, g, b, 255], k * 4);
      }
    }
    this.canvas.getContext('2d')!.putImageData(image, 0, 0);
    this.lat = this.next.lat;
    this.lon = this.next.lon;
    this.ready = true;
  }
}

/** Heading-up moving map with terrain, runways and the route to the destination. */
class MovingMap {
  private readonly terrain: TerrainPicture;
  private readonly pixelsPerMetre: number;

  constructor(rangeNm: number, private readonly radius: number) {
    // Oversized so that corners stay covered while the map turns and moves.
    this.terrain = new TerrainPicture(rangeNm * NM * 3.2);
    this.pixelsPerMetre = radius / (rangeNm * NM);
  }

  /** Draws around the current origin; the caller sets translation and clipping. */
  draw(ctx: CanvasRenderingContext2D, f: CockpitFrame, spanMetres: number) {
    this.terrain.update(f);
    const { data: d, nav } = f;
    const k = this.pixelsPerMetre;
    ctx.save();
    ctx.rotate(-d.headingDeg * DEG);
    const at = (lat: number, lon: number): [number, number] => {
      const [e, n] = localOffset(d.lat, d.lon, lat, lon);
      return [e * k, -n * k];
    };
    const [tx, ty] = at(this.terrain.lat, this.terrain.lon);
    const s = spanMetres * k;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.terrain.canvas, tx - s / 2, ty - s / 2, s, s);

    ctx.strokeStyle = MAGENTA;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(...at(nav.lat, nav.lon));
    ctx.stroke();

    for (const airport of Object.values(AIRPORTS)) {
      ctx.strokeStyle = WHITE;
      ctx.lineWidth = 3;
      for (const r of airport.runways) {
        ctx.beginPath();
        ctx.moveTo(...at(r.ends[0].lat, r.ends[0].lon));
        ctx.lineTo(...at(r.ends[1].lat, r.ends[1].lon));
        ctx.stroke();
      }
      const [x, y] = at(airport.runways[0].ends[0].lat, airport.runways[0].ends[0].lon);
      if (Math.hypot(x, y) > this.radius * 1.5) continue;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(d.headingDeg * DEG);
      label(ctx, airport.id, 0, -14, 15, airport.id === nav.airport.id ? MAGENTA : CYAN, 'center');
      ctx.restore();
    }
    ctx.restore();
  }
}

function label(
  ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, colour = WHITE, align: CanvasTextAlign = 'left',
) {
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
}

function ownship(ctx: CanvasRenderingContext2D, size: number) {
  ctx.fillStyle = WHITE;
  ctx.strokeStyle = '#05090c';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.7, size * 0.75);
  ctx.lineTo(0, size * 0.35);
  ctx.lineTo(-size * 0.7, size * 0.75);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

const degrees = (v: number) => `${String(Math.round(v) % 360).padStart(3, '0')}°`;
const minutes = (m: number | null) => (m === null ? '--:--' : `${Math.floor(m / 60)}:${String(Math.floor(m % 60)).padStart(2, '0')}`);

/** Panel-mounted GPS for the light aircraft. */
export function gpsDisplay(width: number): Display {
  const W = 400, H = 300, range = 8;
  const map = new MovingMap(range, 140);
  return new Display(width, (width * H) / W, W, H, 12, (ctx, f) => {
    const { data: d, nav } = f;
    ctx.fillStyle = '#05090c';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 36, 272, H - 36);
    ctx.clip();
    ctx.translate(136, 190);
    map.draw(ctx, f, range * NM * 3.2);
    ownship(ctx, 13);
    ctx.restore();
    label(ctx, `${range} NM`, 8, H - 14, 14);
    ctx.fillStyle = '#10222b';
    ctx.fillRect(0, 0, W, 34);
    label(ctx, nav.airport.id, 10, 18, 21, MAGENTA);
    label(ctx, `${nav.distanceNm.toFixed(1)} NM`, W - 10, 18, 21, WHITE, 'right');
    const rows: [string, string][] = [
      ['方位', degrees(nav.bearingDeg)],
      ['航向', degrees(d.headingDeg)],
      ['地速', `${d.groundSpeedKt.toFixed(0)} kt`],
      ['尚需', minutes(nav.minutes)],
      ['高度', `${(Math.round(d.altitudeFt / 10) * 10).toFixed(0)} ft`],
    ];
    rows.forEach(([name, value], i) => {
      label(ctx, name, 282, 55 + i * 50, 14, '#9fb2b9');
      label(ctx, value, 282, 77 + i * 50, 21);
    });
  });
}

export function pfdDisplay(width: number, cfg: AircraftConfig): Display {
  return new Display(width, (width * PFD_HEIGHT) / PFD_WIDTH, PFD_WIDTH, PFD_HEIGHT, 30, (ctx, f) => drawPfd(ctx, f.data, cfg));
}

/** Navigation display: compass arc over the moving map. */
export function navigationDisplay(width: number): Display {
  const S = 360, R = 226, range = 20;
  const map = new MovingMap(range, R);
  return new Display(width, width, S, S, 15, (ctx, f) => {
    const { data: d, nav } = f;
    ctx.fillStyle = '#05090c';
    ctx.fillRect(0, 0, S, S);
    const cx = S / 2, cy = 292;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, Math.PI, 0);
    ctx.lineTo(S, S);
    ctx.lineTo(0, S);
    ctx.clip();
    ctx.translate(cx, cy);
    map.draw(ctx, f, range * NM * 3.2);
    ctx.restore();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = WHITE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, R, Math.PI, 0);
    ctx.stroke();
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, R / 2, Math.PI, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let h = 0; h < 360; h += 5) {
      const rel = ((h - d.headingDeg + 540) % 360) - 180;
      if (Math.abs(rel) > 55) continue;
      ctx.save();
      ctx.rotate(rel * DEG);
      ctx.beginPath();
      ctx.moveTo(0, -R);
      ctx.lineTo(0, -R - (h % 10 === 0 ? 11 : 6));
      ctx.stroke();
      if (h % 30 === 0) label(ctx, String(h / 10), 0, -R - 21, 16, WHITE, 'center');
      ctx.restore();
    }
    const toward = ((nav.bearingDeg - d.headingDeg + 540) % 360) - 180;
    ctx.save();
    ctx.rotate(clamp(toward, -55, 55) * DEG);
    ctx.fillStyle = MAGENTA;
    ctx.beginPath();
    ctx.moveTo(0, -R + 2);
    ctx.lineTo(-7, -R + 15);
    ctx.lineTo(7, -R + 15);
    ctx.fill();
    ctx.restore();
    ownship(ctx, 13);
    label(ctx, String(range / 2), 7, -R / 2 - 9, 13);
    ctx.restore();

    ctx.fillStyle = '#05090c';
    ctx.fillRect(cx - 32, 4, 64, 26);
    ctx.strokeRect(cx - 32, 4, 64, 26);
    label(ctx, degrees(d.headingDeg), cx, 18, 18, WHITE, 'center');
    label(ctx, `GS ${d.groundSpeedKt.toFixed(0)}`, 8, 15, 16);
    label(ctx, `TAS ${d.tasKt.toFixed(0)}`, 8, 35, 16);
    label(ctx, nav.airport.id, S - 8, 15, 17, MAGENTA, 'right');
    label(ctx, `${nav.distanceNm.toFixed(1)} NM`, S - 8, 35, 16, WHITE, 'right');
    label(ctx, minutes(nav.minutes), S - 8, 55, 16, WHITE, 'right');
    ctx.save();
    ctx.translate(20, 66);
    ctx.rotate((d.windFromDeg + 180 - d.headingDeg) * DEG);
    ctx.strokeStyle = ctx.fillStyle = GREEN;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 11);
    ctx.lineTo(0, -6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(-5, -4);
    ctx.lineTo(5, -4);
    ctx.fill();
    ctx.restore();
    label(ctx, `${degrees(d.windFromDeg)}/${d.windKt.toFixed(0)}`, 38, 66, 15, GREEN);
  });
}

/** Engine and systems display for the airliner. */
export function systemsDisplay(width: number, cfg: AircraftConfig): Display {
  const S = 360;
  return new Display(width, width, S, S, 12, (ctx, { data: d }) => {
    ctx.fillStyle = '#05090c';
    ctx.fillRect(0, 0, S, S);
    // Both engines share one throttle in the flight model, so both read the same.
    [95, 265].forEach((x, i) => {
      ctx.save();
      ctx.translate(x, 92);
      const start = 150 * DEG, sweep = 210 * DEG;
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#42535b';
      ctx.beginPath();
      ctx.arc(0, 0, 58, start, start + sweep);
      ctx.stroke();
      const a = start + sweep * clamp(d.engineSpeed / 105, 0, 1);
      ctx.fillStyle = 'rgba(159,178,185,0.3)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 55, start, a);
      ctx.fill();
      ctx.strokeStyle = WHITE;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * 58, Math.sin(a) * 58);
      ctx.stroke();
      ctx.restore();
      label(ctx, d.engineSpeed.toFixed(1), x + 50, 72, 25, WHITE, 'right');
      label(ctx, `N1  ${i + 1}`, x, 140, 15, CYAN, 'center');
    });
    ctx.strokeStyle = '#33434b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(12, 162);
    ctx.lineTo(S - 12, 162);
    ctx.moveTo(180, 172);
    ctx.lineTo(180, S - 14);
    ctx.stroke();

    label(ctx, '燃油 kg', 16, 184, 15, CYAN);
    label(ctx, d.fuelKg.toFixed(0), 164, 184, 23, d.fuelKg < cfg.fuelCapacity * 0.08 ? AMBER : WHITE, 'right');
    label(ctx, '油門', 16, 220, 15, CYAN);
    label(ctx, `${Math.round(d.throttle * 100)}%`, 164, 220, 23, WHITE, 'right');
    label(ctx, '襟翼', 16, 256, 15, CYAN);
    const target = cfg.flaps.detents.find((f) => f.label === d.flapLabel)!.amount;
    label(ctx, d.flapLabel, 164, 256, 23, Math.abs(d.flaps - target) > 0.01 ? AMBER : GREEN, 'right');
    ctx.fillStyle = '#24323a';
    ctx.fillRect(16, 274, 148, 8);
    ctx.fillStyle = GREEN;
    ctx.fillRect(16, 274, 148 * d.flaps, 8);
    label(ctx, '減速板', 16, 306, 15, CYAN);
    label(ctx, d.spoilers > 0.05 ? '伸出' : '收起', 164, 306, 19, d.spoilers > 0.05 ? AMBER : WHITE, 'right');
    label(ctx, '煞車', 16, 338, 15, CYAN);
    label(ctx, d.brake > 0.1 ? '作用' : '鬆開', 164, 338, 19, d.brake > 0.1 ? AMBER : WHITE, 'right');

    label(ctx, '起落架', 196, 184, 15, CYAN);
    for (const [x, y] of [[270, 214], [236, 254], [304, 254]]) {
      const colour = d.gear > 0.99 ? GREEN : d.gear > 0.01 ? AMBER : '#42535b';
      ctx.strokeStyle = colour;
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 27, y - 14, 54, 28);
      label(ctx, d.gear > 0.99 ? '放下' : d.gear > 0.01 ? '運作' : '收起', x, y + 1, 17, colour, 'center');
    }
    const alerts: [boolean, string, string][] = [
      [d.stalled || d.stallWarning, '失速', RED],
      [d.overspeed, '超速', RED],
      [d.fuelKg < cfg.fuelCapacity * 0.08, '燃油不足', AMBER],
    ];
    alerts.filter(([on]) => on).forEach(([, text, colour], i) => label(ctx, text, 196, 292 + i * 24, 19, colour));
  });
}
