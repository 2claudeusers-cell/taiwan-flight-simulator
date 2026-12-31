import { AIRPORTS, layoutPosition, runwayCoords } from '../../game/airport/airports';
import type { AirportId } from '../../game/airport/airports';
import { LAYOUTS } from '../../game/airport/layouts';

/** Pavement and shoulder widths of an ICAO code E taxiway. */
const TAXIWAY = 23;
const SHOULDER = 38;
const YELLOW = '#e3b428';

interface Shape {
  path: Path2D;
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Map tile bounds in the airport's local metres. */
export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

function shape(p: number[], closed = false): Shape {
  const path = new Path2D();
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    path.lineTo(p[i], p[i + 1]);
    west = Math.min(west, p[i]);
    east = Math.max(east, p[i]);
    south = Math.min(south, p[i + 1]);
    north = Math.max(north, p[i + 1]);
  }
  if (closed) path.closePath();
  return { path, west, south, east, north };
}

/** Name of the runway a holding line protects, such as "05L-23R". */
function runwayName(id: AirportId, x: number, y: number) {
  const { lat, lon } = layoutPosition(id, x, y);
  const [nearest] = AIRPORTS[id].runways
    .map((r) => ({ r, off: Math.abs(runwayCoords(r, lat, lon)[1]) }))
    .sort((a, b) => a.off - b.off);
  return nearest.r.ends.map((e) => e.name).join('-');
}

/** Paints taxiways, aprons, stands and holding lines. The context maps local metres, y north. */
export function createLayoutPainter(id: AirportId, grass: () => CanvasPattern | null) {
  const layout = LAYOUTS[id];
  if (!layout) return null;
  const taxiways = layout.taxiways.map((t) => shape(t.p));
  const aprons = layout.aprons.map((p) => shape(p, true));
  const stands = layout.stands.map((s) => shape(s.p));
  const buildings = layout.buildings.map((b) => shape(b.p, true));
  const holds = layout.holds.map(([x, y, dx, dy]) => ({ x, y, dx, dy, name: runwayName(id, x, y) }));

  const all = [...taxiways, ...aprons, ...buildings];
  const extent: Bounds = {
    west: Math.min(...all.map((s) => s.west)), south: Math.min(...all.map((s) => s.south)),
    east: Math.max(...all.map((s) => s.east)), north: Math.max(...all.map((s) => s.north)),
  };

  const paint = (ctx: CanvasRenderingContext2D, view: Bounds, metresPerPixel: number) => {
    const near = (list: Shape[], pad: number) => list.filter((s) =>
      s.west - pad < view.east && s.east + pad > view.west && s.south - pad < view.north && s.north + pad > view.south);
    const stroke = (list: Shape[], width: number, style: string | CanvasPattern) => {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      for (const s of list) ctx.stroke(s.path);
    };
    const fill = (list: Shape[], style: string | CanvasPattern) => {
      ctx.fillStyle = style;
      for (const s of list) ctx.fill(s.path);
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (AIRPORTS[id].imageryMasked) {
      const pattern = grass()!;
      const wide = near([...taxiways, ...aprons, ...buildings], 130);
      for (const [width, alpha] of [[240, 0.5], [190, 0.7], [150, 1]]) {
        ctx.globalAlpha = alpha;
        stroke(wide, width, pattern);
      }
      ctx.globalAlpha = 1;
      fill(wide.filter((s) => !taxiways.includes(s)), pattern);
    }

    const taxi = near(taxiways, SHOULDER / 2);
    const apron = near(aprons, 8);
    stroke(taxi, SHOULDER, '#77766f');
    stroke(apron, 12, '#77766f');
    // Painting every edge first and all pavement afterwards leaves lines only on the outer outline.
    stroke(taxi, TAXIWAY + 1.2, YELLOW);
    stroke(taxi, TAXIWAY, '#66676a');
    fill(apron, '#8d8c86');
    if (metresPerPixel < 0.7) {
      // Concrete slab joints.
      for (const s of apron) {
        ctx.save();
        ctx.clip(s.path);
        ctx.fillStyle = 'rgba(0,0,0,0.13)';
        const w = view.east - view.west, h = view.north - view.south;
        for (let x = Math.floor(view.west / 7.5) * 7.5; x < view.east; x += 7.5) ctx.fillRect(x, view.south, 0.18, h);
        for (let y = Math.floor(view.south / 7.5) * 7.5; y < view.north; y += 7.5) ctx.fillRect(view.west, y, w, 0.18);
        ctx.restore();
      }
    }

    // Soft shade where buildings meet the ground.
    const built = near(buildings, 20);
    for (const width of [26, 16, 8]) stroke(built, width, 'rgba(20,22,26,0.13)');
    fill(built, '#55565a');

    const lines = near(stands, 2);
    stroke(lines, 1, 'rgba(30,30,32,0.35)');
    stroke(lines, 0.45, YELLOW);
    stroke(taxi, 1.1, 'rgba(25,25,28,0.45)');
    stroke(taxi, 0.5, YELLOW);

    for (const h of holds) {
      if (h.x < view.west - 30 || h.x > view.east + 30 || h.y < view.south - 30 || h.y > view.north + 30) continue;
      ctx.save();
      // x to the right and y backwards, as seen by a pilot facing the runway.
      ctx.transform(h.dy, -h.dx, -h.dx, -h.dy, h.x, h.y);
      ctx.fillStyle = '#26262a';
      ctx.fillRect(-13, -1.6, 26, 3.2);
      ctx.fillStyle = YELLOW;
      ctx.fillRect(-13, 0.95, 26, 0.35);
      ctx.fillRect(-13, 0.25, 26, 0.35);
      for (let x = -13; x < 13; x += 1.8) {
        ctx.fillRect(x, -0.55, 0.9, 0.35);
        ctx.fillRect(x, -1.25, 0.9, 0.35);
      }
      for (const side of [-6, 6]) {
        ctx.fillStyle = '#b3251f';
        ctx.fillRect(side - 4.6, 3.4, 9.2, 3.2);
        ctx.fillStyle = '#fff';
        ctx.save();
        ctx.translate(side, 5);
        ctx.scale(0.024, 0.024);
        ctx.font = 'bold 84px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(h.name, 0, 4, 350);
        ctx.restore();
      }
      ctx.restore();
    }
  };
  return { extent, paint };
}
