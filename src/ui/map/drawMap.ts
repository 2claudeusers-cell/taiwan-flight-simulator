import { AIRPORTS, layoutPosition } from '../../game/airport/airports';
import type { AirportId } from '../../game/airport/airports';
import { LAYOUTS } from '../../game/airport/layouts';
import type { Game } from '../../game/Game';
import { airportCentre } from '../../game/navigation/navigation';
import { DEG } from '../../game/physics/math';
import type { ReliefTiles } from './ReliefTiles';
import { metresPerPixel, project, scaleBar, worldSize } from './view';
import type { MapView } from './view';

const FONT = '"Noto Sans TC", "Microsoft JhengHei UI", "Microsoft JhengHei", system-ui, sans-serif';
const INK = 'rgba(6, 13, 17, 0.85)';
const WHITE = '#f1f5f6', CYAN = '#7fe0f2', MAGENTA = '#ff7be5', AMBER = '#ffb52e', GREEN = '#58d68d';

/** Names for orientation only; approximate centres, in degrees. */
const PLACES: [name: string, lat: number, lon: number, fromZoom: number][] = [
  ['基隆', 25.128, 121.74, 8.5], ['宜蘭', 24.757, 121.754, 7.5], ['新竹', 24.804, 120.972, 7.5], ['嘉義', 23.48, 120.449, 8],
  ['臺南', 22.993, 120.205, 7.5], ['恆春', 22.004, 120.744, 7.5], ['臺東', 22.755, 121.15, 7], ['花蓮', 23.977, 121.604, 7],
  ['玉山', 23.47, 120.957, 7], ['日月潭', 23.865, 120.915, 8.5], ['澎湖', 23.566, 119.58, 7], ['金門', 24.44, 118.35, 7],
  ['臺北 101', 25.0339, 121.5645, 11], ['觀音山', 25.136, 121.427, 10.5],
];

export interface MapSize {
  width: number;
  height: number;
  /** Canvas pixels per CSS pixel. */
  ratio: number;
}

/** Everything is centred: (0, 0) is the middle of the map. */
export function drawMap(ctx: CanvasRenderingContext2D, game: Game, view: MapView, tiles: ReliefTiles, { width, height, ratio }: MapSize) {
  ctx.setTransform(ratio, 0, 0, ratio, (width * ratio) / 2, (height * ratio) / 2);
  ctx.lineJoin = ctx.lineCap = 'round';
  const complete = tiles.draw(ctx, view.x, view.y, worldSize(view.zoom), width, height, ratio);

  const at = (lat: number, lon: number) => project(view, lat, lon);
  const visible = ([x, y]: [number, number], margin = 60) => Math.abs(x) < width / 2 + margin && Math.abs(y) < height / 2 + margin;
  const text = (s: string, x: number, y: number, size: number, colour: string, align: CanvasTextAlign = 'center') => {
    ctx.font = `600 ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.strokeText(s, x, y);
    ctx.fillStyle = colour;
    ctx.fillText(s, x, y);
  };
  const line = (points: [number, number][], colour: string, thick: number, dash: number[] = []) => {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.setLineDash(dash);
    ctx.strokeStyle = colour;
    ctx.lineWidth = thick;
    ctx.stroke();
    ctx.setLineDash([]);
  };

  for (const [name, lat, lon, from] of PLACES) {
    const p = at(lat * DEG, lon * DEG);
    if (view.zoom < from || !visible(p)) continue;
    ctx.fillStyle = '#d5dfe1';
    ctx.fillRect(p[0] - 1.5, p[1] - 1.5, 3, 3);
    // Landmarks have their name below, clear of the airport names.
    text(name, p[0], p[1] + (from > 10 ? 13 : -11), 13, '#d5dfe1');
  }

  const perPixel = metresPerPixel(view);
  if (view.zoom > 12) for (const id of Object.keys(LAYOUTS) as AirportId[]) drawTaxiways(id);
  function drawTaxiways(id: AirportId) {
    const centre = airportCentre(AIRPORTS[id]);
    if (!visible(at(centre.lat, centre.lon), 6000 / perPixel)) return;
    const pairs = (p: number[]) => {
      const out: [number, number][] = [];
      for (let i = 0; i + 1 < p.length; i += 2) {
        const { lat, lon } = layoutPosition(id, p[i], p[i + 1]);
        out.push(at(lat, lon));
      }
      return out;
    };
    for (const { p } of LAYOUTS[id]!.taxiways) line(pairs(p), '#8d9a9e', Math.max(1, 23 / perPixel));
  }

  const { data, run } = game;
  const nav = game.nav();
  const here = at(data.lat, data.lon);

  // Names go on last, so that the route never crosses them out.
  const names: (() => void)[] = [];
  for (const { id, name, runways } of Object.values(AIRPORTS)) {
    const centre = airportCentre(AIRPORTS[id]);
    const c = at(centre.lat, centre.lon);
    if (!visible(c, 6000 / perPixel)) continue;
    const target = id === nav.label;
    const colour = target ? MAGENTA : CYAN;
    let top = c[1];
    for (const r of runways) {
      const ends = r.ends.map((e) => at(e.lat, e.lon)) as [[number, number], [number, number]];
      line(ends, INK, Math.max(5, r.width / perPixel + 2));
      line(ends, WHITE, Math.max(2.5, r.width / perPixel));
      top = Math.min(top, ends[0][1], ends[1][1]);
      if (view.zoom < 12) continue;
      ends.forEach(([x, y], i) => {
        const [ox, oy] = ends[1 - i];
        const l = Math.hypot(x - ox, y - oy);
        text(r.ends[i].name, x + ((x - ox) / l) * 18, y + ((y - oy) / l) * 18, 13, WHITE);
      });
    }
    if (view.zoom < 9) {
      ctx.beginPath();
      ctx.arc(c[0], c[1], 5, 0, 2 * Math.PI);
      ctx.fillStyle = colour;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }
    // Taoyuan and Songshan are too close for centred names on a small scale.
    const y = Math.min(top, c[1] - 6) - 15;
    if (view.zoom < 8.5) names.push(() => text(id, c[0] + (id === 'RCTP' ? 6 : 0), c[1] - 16, 14, colour, id === 'RCTP' ? 'right' : id === 'RCSS' ? 'left' : 'center'));
    else names.push(() => text(`${name.replace('國際機場', '機場')} ${id}`, c[0], y, 14, colour));
  }

  // Flown path, then the way ahead.
  const { points } = game.trail;
  if (points.length) {
    const flown: [number, number][] = [];
    for (let i = 0; i < points.length; i += 2) flown.push(at(points[i], points[i + 1]));
    flown.push(here);
    line(flown, INK, 4);
    line(flown, WHITE, 2);
  }
  const taxi = game.taxiPath();
  if (taxi.length) line(taxi.map((p) => at(p.lat, p.lon)), GREEN, 4);

  const ahead = game.routeAhead().map((p) => at(p.lat, p.lon));
  const way = [here, ...ahead];
  line(way, INK, 5.5);
  line(way, MAGENTA, 3, run ? [] : [9, 7]);
  run?.mission.gates.forEach((g, i) => {
    const [x, y] = at(g.lat, g.lon);
    const done = i < run.gate;
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, 2 * Math.PI);
    ctx.fillStyle = i === run.gate ? AMBER : done ? '#46555b' : '#e8eef0';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.font = `700 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = done ? '#aebcc1' : '#1d1400';
    ctx.fillText(done ? '✓' : String(i + 1), x, y + 0.5);
  });

  names.forEach((draw) => draw());

  ctx.save();
  ctx.translate(...here);
  ctx.rotate(data.headingDeg * DEG);
  ctx.beginPath();
  for (const [x, y] of [[0, -15], [10.5, 11], [0, 5.5], [-10.5, 11]]) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.lineWidth = 4;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = AMBER;
  ctx.fill();
  ctx.restore();

  // Scale and north, in the lower left corner.
  const bar = scaleBar(perPixel, 110);
  const x = 16 - width / 2, y = height / 2 - 16;
  line([[x, y - 6], [x, y], [x + bar.pixels, y], [x + bar.pixels, y - 6]], INK, 5);
  line([[x, y - 6], [x, y], [x + bar.pixels, y], [x + bar.pixels, y - 6]], WHITE, 2);
  text(bar.metres < 1000 ? `${bar.metres} 公尺` : `${bar.metres / 1000} 公里`, x + bar.pixels / 2, y - 14, 13, WHITE);
  if (!complete) text('地形載入中', 0, height / 2 - 18, 13, WHITE);
  text('北 ↑', width / 2 - 14, 18 - height / 2, 14, WHITE, 'right');
}

/** Airport within reach of a click, or null. Coordinates from the middle of the map. */
export function airportAt(view: MapView, x: number, y: number): AirportId | null {
  let best: AirportId | null = null, distance = 34;
  for (const airport of Object.values(AIRPORTS)) {
    const c = airportCentre(airport);
    const [px, py] = project(view, c.lat, c.lon);
    // The name sits above the runways.
    const d = Math.min(Math.hypot(px - x, py - y), Math.hypot((px - x) / 2.2, py - 20 - y));
    if (d < distance) [best, distance] = [airport.id, d];
  }
  return best;
}
