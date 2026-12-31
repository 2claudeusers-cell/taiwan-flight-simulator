// Converts raw OpenStreetMap data (Overpass "out geom" JSON) into the airport layouts used by the game.
// Usage: node scripts/import-airport.mjs <folder with RCSS.json and RCTP.json>
// The output is derived from OpenStreetMap and stays under the ODbL; see docs/DATA_SOURCES.md.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const R = 6371000;
const DEG = Math.PI / 180;
const OUT = 'src/game/airport/layouts';

// `skip` drops features the official imagery masks (military) or that lie away from the civil airport.
const AIRPORTS = {
  RCSS: {
    origin: [25.0695, 121.553],
    runways: [[25.0699005, 121.5400009, 25.0690994, 121.5660019]],
    skip: (e, points) => /軍機|直升機|觀景台/.test(e.tags.name ?? '') ||
      (e.tags.aeroway === 'parking_position' && (/MIL|^A\d/.test(e.tags.ref ?? '') || points[0][0] < -600)),
  },
  RCTP: {
    origin: [25.0787, 121.2337],
    runways: [[25.0729008, 121.2160034, 25.0944748, 121.2433777], [25.0608425, 121.2234879, 25.0832996, 121.2519989]],
    skip: (e, points) => /中隊/.test(e.tags.name ?? '') || points.some(([, y]) => y < -2060),
  },
};

const round = (v) => Math.round(v * 10) / 10;
const area = (p) => p.reduce((s, a, i) => {
  const b = p[(i + 1) % p.length];
  return s + a[0] * b[1] - b[0] * a[1];
}, 0) / 2;

/** Closed OSM way to an open, counter-clockwise ring. */
function ring(points) {
  const p = points.slice(0, -1);
  return (area(p) < 0 ? p.reverse() : p).flat();
}

function height(e, size) {
  if (e.tags.height) return parseFloat(e.tags.height);
  if (e.tags['building:levels']) return Number(e.tags['building:levels']) * 4.5 + 3;
  if (e.tags.aeroway === 'hangar') return round(Math.min(32, Math.max(12, Math.sqrt(size) * 0.22)));
  return 17;
}

mkdirSync(OUT, { recursive: true });
for (const [id, { origin, runways, skip }] of Object.entries(AIRPORTS)) {
  const project = (lat, lon) => [round((lon - origin[1]) * DEG * R * Math.cos(origin[0] * DEG)), round((lat - origin[0]) * DEG * R)];
  const source = JSON.parse(readFileSync(join(process.argv[2], `${id}.json`), 'utf8'));
  const out = {
    source: '© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright',
    date: source.osm3s.timestamp_osm_base.slice(0, 10),
    origin, taxiways: [], aprons: [], stands: [], holds: [], buildings: [], bridges: [],
  };
  for (const e of source.elements) {
    const points = e.type === 'node' ? [project(e.lat, e.lon)] : (e.geometry ?? []).map((g) => project(g.lat, g.lon));
    if (!points.length || skip(e, points) || e.tags.construction || /closed/.test(e.tags.ref ?? '')) continue;
    const { aeroway, ref } = e.tags;
    if (aeroway === 'taxiway') out.taxiways.push({ ref: ref ?? '', p: points.flat() });
    if (aeroway === 'apron') out.aprons.push(ring(points));
    if (aeroway === 'parking_position' && points.length > 1) out.stands.push({ ref: ref ?? '', p: points.flat() });
    if (aeroway === 'jet_bridge') out.bridges.push(points.flat());
    if (/^(terminal|hangar|tower)$/.test(aeroway)) {
      const p = ring(points);
      out.buildings.push({ kind: aeroway, name: e.tags.name ?? '', height: height(e, Math.abs(area(points))), p });
    }
  }
  // Holding lines: where a taxiway crosses 90 m from a runway centreline (ICAO, precision approach).
  for (const [lat0, lon0, lat1, lon1] of runways) {
    const a = project(lat0, lon0), b = project(lat1, lon1);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    const along = (x, y) => (x - a[0]) * ux + (y - a[1]) * uy;
    const across = (x, y) => (x - a[0]) * uy - (y - a[1]) * ux;
    for (const { p } of out.taxiways) {
      for (let i = 0; i + 3 < p.length; i += 2) {
        const [x0, y0, x1, y1] = p.slice(i, i + 4);
        const d0 = Math.abs(across(x0, y0)), d1 = Math.abs(across(x1, y1));
        if ((d0 - 90) * (d1 - 90) >= 0) continue;
        const t = (90 - d0) / (d1 - d0);
        const x = round(x0 + (x1 - x0) * t), y = round(y0 + (y1 - y0) * t);
        const s = along(x, y);
        if (s < -60 || s > len + 60 || out.holds.some((h) => Math.hypot(h[0] - x, h[1] - y) < 15)) continue;
        // Direction towards the runway.
        const sign = d1 < d0 ? 1 : -1;
        const l = Math.hypot(x1 - x0, y1 - y0);
        out.holds.push([x, y, Math.round((sign * (x1 - x0) / l) * 1000) / 1000, Math.round((sign * (y1 - y0) / l) * 1000) / 1000]);
      }
    }
  }
  const text = JSON.stringify(out).replace(/("(?:taxiways|aprons|stands|holds|buildings|bridges)":)/g, '\n$1');
  writeFileSync(join(OUT, `${id}.json`), `${text}\n`);
  const length = out.taxiways.reduce((s, { p }) => {
    for (let i = 0; i + 3 < p.length; i += 2) s += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
    return s;
  }, 0);
  console.log(id, text.length, 'bytes', Object.entries(out).filter(([, v]) => Array.isArray(v)).map(([k, v]) => `${k} ${v.length}`).join(', '), `taxi ${Math.round(length)} m`);
}
