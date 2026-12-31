// Converts raw OpenStreetMap buildings (Overpass "out tags geom" JSON) into the compact city used by the game,
// and prepares the street level ground under it.
// Usage: node scripts/import-city.mjs <buildings.json>
// The buildings stay under the ODbL; see docs/DATA_SOURCES.md.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const R = 6371000;
const DEG = Math.PI / 180;
const BOX = { south: 25.025, west: 121.515, north: 25.075, east: 121.58 };
const ORIGIN = [25.05, 121.5475];
/** Metres per stored unit; 16-bit numbers then reach 6.5 km from the origin. */
const UNIT = 0.2;
const FLOOR = 3.2;
const KIND = { house: 1, apartments: 2, office: 3, public: 4, industrial: 5 };

const project = (lat, lon) => [(lon - ORIGIN[1]) * DEG * R * Math.cos(ORIGIN[0] * DEG), (lat - ORIGIN[0]) * DEG * R];
const area = (p) => p.reduce((s, a, i) => {
  const b = p[(i + 1) % p.length];
  return s + a[0] * b[1] - b[0] * a[1];
}, 0) / 2;
const inside = (p, [x, y]) => {
  let hit = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) hit = !hit;
  }
  return hit;
};
const middle = (p) => p.reduce((s, a) => [s[0] + a[0] / p.length, s[1] + a[1] / p.length], [0, 0]);
const oriented = (p, sign) => (Math.sign(area(p)) === sign ? p : [...p].reverse());

/** Joins the member ways of a multipolygon into closed rings. */
function stitch(ways) {
  const rest = ways.map((w) => w.map((g) => [g.lat, g.lon]));
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const rings = [];
  while (rest.length) {
    const r = rest.pop();
    for (let grown = true; grown && !same(r[0], r.at(-1));) {
      grown = false;
      for (let i = 0; i < rest.length; i++) {
        if (same(rest[i].at(-1), r.at(-1))) rest[i].reverse();
        if (!same(rest[i][0], r.at(-1))) continue;
        r.push(...rest.splice(i, 1)[0].slice(1));
        grown = true;
        break;
      }
    }
    if (same(r[0], r.at(-1)) && r.length > 3) rings.push(r.slice(0, -1).map(([lat, lon]) => project(lat, lon)));
  }
  return rings;
}

/** Cuts a courtyard into its outline through a slit, so that every building is one ring. */
function cutHole(outer, hole) {
  let best = [Infinity, 0, 0];
  outer.forEach((a, i) => hole.forEach((b, j) => {
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (d < best[0]) best = [d, i, j];
  }));
  const [, i, j] = best;
  return [...outer.slice(0, i + 1), ...hole.slice(j), ...hole.slice(0, j + 1), ...outer.slice(i)];
}

/** Drops corners that move the outline by less than `tolerance` metres. */
function simplify(p, tolerance) {
  const q = [...p];
  for (let i = 0; i < q.length && q.length > 4;) {
    const a = q[(i + q.length - 1) % q.length], b = q[i], c = q[(i + 1) % q.length];
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const d = l < 0.01 ? Infinity : Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / l;
    if (d < tolerance) q.splice(i, 1);
    else i++;
  }
  return q;
}

function outlines(e) {
  if (e.type === 'way') {
    const g = e.geometry ?? [];
    return g.length > 3 && g[0].lat === g.at(-1).lat && g[0].lon === g.at(-1).lon ? [oriented(g.slice(0, -1).map((v) => project(v.lat, v.lon)), 1)] : [];
  }
  const members = (role) => stitch((e.members ?? []).filter((m) => m.type === 'way' && m.geometry && (m.role || 'outer') === role).map((m) => m.geometry));
  const holes = members('inner').filter((h) => Math.abs(area(h)) > 40);
  return members('outer').map((o) => {
    let ring = oriented(o, 1);
    for (const h of holes) if (inside(o, middle(h))) ring = cutHole(ring, oriented(h, -1));
    return ring;
  });
}

function kindOf(t) {
  const b = t.building ?? t['building:part'];
  if (/^(house|residential|detached|terrace|hut|shed|outbuilding|service|toilets|garage|temple|shrine)$/.test(b)) return KIND.house;
  if (/^(commercial|office|hotel|retail|bank)$/.test(b) || t.office) return KIND.office;
  if (/^(school|university|hospital|public|government|church|train_station|transportation|stadium|civic|college)$/.test(b)) return KIND.public;
  if (/^(industrial|warehouse|parking|hangar)$/.test(b)) return KIND.industrial;
  return KIND.apartments;
}

const number = (v) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : 0);
const topOf = (t) => number(t.height) || (number(t['building:levels']) ? number(t['building:levels']) * FLOOR + 1 : 0);
const bottomOf = (t) => number(t.min_height) || number(t['building:min_level']) * FLOOR;

const source = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const airport = JSON.parse(readFileSync('src/game/airport/layouts/RCSS.json', 'utf8'));
const pairs = (p) => Array.from({ length: p.length / 2 }, (_, i) => {
  const x = p[i * 2], y = p[i * 2 + 1];
  return project(airport.origin[0] + y / R / DEG, airport.origin[1] + x / (R * Math.cos(airport.origin[0] * DEG)) / DEG);
});
// The airfield has its own buildings; nothing else may stand between its taxiways.
const field = [...airport.taxiways, ...airport.stands].flatMap(({ p }) => pairs(p));
const terminals = airport.buildings.map(({ p }) => pairs(p));
const onAirfield = (p) => {
  const m = middle(p);
  return terminals.some((t) => inside(t, m) || t.some((v) => inside(p, v))) || field.some((v) => inside(p, v) || Math.hypot(v[0] - m[0], v[1] - m[1]) < 45);
};

const buildings = [], parts = [], dropped = {};
const drop = (why) => (dropped[why] = (dropped[why] ?? 0) + 1);
for (const e of source.elements) {
  const t = e.tags;
  const isPart = Boolean(t['building:part']) && !t.building;
  if (t.location === 'underground' || number(t.layer) < 0) { drop('underground'); continue; }
  if ((t.building === 'roof' || t.building === 'construction') && !t.height) { drop('canopy or under construction'); continue; }
  if (t.military || t['building:part'] === 'no') { drop('military'); continue; }
  for (const p of outlines(e)) {
    const size = area(p);
    if (size < 14) { drop('tiny'); continue; }
    if (onAirfield(p)) { drop('airfield'); continue; }
    (isPart ? parts : buildings).push({ id: `${e.type}/${e.id}`, p, size, m: middle(p), top: topOf(t), bottom: bottomOf(t), kind: kindOf(t), estimated: false, name: t.name ?? '' });
  }
}

/** Spatial buckets, 150 m wide. */
const CELL = 150;
const bucket = (list) => {
  const map = new Map();
  for (const b of list) {
    const key = `${Math.floor(b.m[0] / CELL)},${Math.floor(b.m[1] / CELL)}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(b);
  }
  return (m, reach) => {
    const out = [], [cx, cy] = m.map((v) => Math.floor(v / CELL));
    for (let x = cx - reach; x <= cx + reach; x++) for (let y = cy - reach; y <= cy + reach; y++) out.push(...(map.get(`${x},${y}`) ?? []));
    return out;
  };
};

// Missing heights: the middle value of similar buildings nearby.
const known = bucket(buildings.filter((b) => b.top));
let estimated = 0;
for (const b of buildings) {
  if (b.top) continue;
  estimated++;
  b.estimated = true;
  if (b.size < 40) { b.top = 4; continue; }
  const near = known(b.m, 2).filter((k) => !k.estimated && k.size > b.size / 3 && k.size < b.size * 3)
    .map((k) => [Math.hypot(k.m[0] - b.m[0], k.m[1] - b.m[1]) * (k.kind === b.kind ? 1 : 2), k.top]).sort((x, y) => x[0] - y[0]).slice(0, 9).map((k) => k[1]).sort((x, y) => x - y);
  const guess = near.length > 2 ? near[near.length >> 1] : { 1: 10, 2: 15, 3: 18, 4: 14, 5: 9 }[b.kind];
  b.top = Math.min(b.kind === KIND.apartments || b.kind === KIND.office ? 45 : 20, guess);
}

// A building that is described by its parts is drawn from them.
const partsNear = bucket(parts);
let replaced = 0;
const kept = [];
for (const b of buildings) {
  b.seed = Math.abs(Math.round(b.m[0] * 7 + b.m[1] * 13)) % 64;
  const own = partsNear(b.m, b.size > 20000 ? 3 : 1).filter((q) => !q.owner && inside(b.p, q.m));
  for (const q of own) q.owner = b;
  // Overlapping parts count twice, so only those that reach the ground are added up.
  const covered = own.filter((q) => q.bottom < 4).reduce((s, q) => s + q.size, 0) / b.size;
  if (covered > 0.8) { replaced++; for (const q of own) kept.push({ ...q, top: q.top || b.top, estimated: !q.top, kind: b.kind, seed: b.seed }); }
  else {
    kept.push(b);
    for (const q of own) if (q.top > b.top) kept.push({ ...q, kind: b.kind, seed: b.seed });
  }
}
for (const q of parts) if (!q.owner && q.top) kept.push({ ...q, seed: Math.abs(Math.round(q.m[0] * 7 + q.m[1] * 13)) % 64 });

// Landmarks are modelled in src/game/city/landmarks.ts instead.
const LANDMARKS = { tower: 'way/1159328965', dome: 'way/442195153', arena: 'way/244001544' };
const marks = {};
for (const [name, id] of Object.entries(LANDMARKS)) {
  const b = buildings.find((k) => k.id === id);
  if (!b) throw new Error(`${name} not found`);
  marks[name] = b;
}
const out = kept.filter((b) => !Object.values(marks).some((m) => m === b || (inside(m.p, b.m) && b.size < m.size * 1.05)) && b.top > b.bottom + 0.5);

const data = [];
let corners = 0;
for (const b of out) {
  const p = simplify(b.p, 0.4).map((v) => v.map((c) => Math.round(c / UNIT)));
  const ring = p.filter((v, i) => { const n = p[(i + 1) % p.length]; return v[0] !== n[0] || v[1] !== n[1]; });
  if (ring.length < 3) continue;
  corners += ring.length;
  data.push(ring.length, Math.round(b.top * 10), Math.round(b.bottom * 10), b.kind + (b.estimated ? 8 : 0) + b.seed * 16, ...ring.flat());
}
if (data.some((v) => v > 32767 || v < -32768)) throw new Error('number out of range');
mkdirSync('public/data', { recursive: true });
writeFileSync('public/data/taipei-buildings.bin', Buffer.from(Int16Array.from(data).buffer));

// ---- Street level ground ----
// Global elevation data shows roof tops in dense districts. Opening (minimum, then maximum) removes
// everything narrower than a few blocks, while the slopes of real hills survive.
const LEVEL = 13, STEP = 40, MARGIN = 440;
function png(buffer) {
  let at = 8, width = 0, height = 0, channels = 3;
  const idat = [];
  while (at < buffer.length) {
    const length = buffer.readUInt32BE(at), type = buffer.toString('latin1', at + 4, at + 8), body = buffer.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      [width, height] = [body.readUInt32BE(0), body.readUInt32BE(4)];
      if (body[8] !== 8 || ![2, 6].includes(body[9]) || body[12]) throw new Error('unsupported PNG');
      channels = body[9] === 6 ? 4 : 3;
    }
    if (type === 'IDAT') idat.push(body);
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * channels, px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[y * stride + x - channels] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= channels && y ? px[(y - 1) * stride + x - channels] : 0;
      const q = a + b - c, [pa, pb, pc] = [Math.abs(q - a), Math.abs(q - b), Math.abs(q - c)];
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      px[y * stride + x] = raw[y * (stride + 1) + 1 + x] + guess;
    }
  }
  return (x, y) => { const i = y * stride + x * channels; return Math.max(0, px[i] * 256 + px[i + 1] + px[i + 2] / 256 - 32768); };
}
const n = 2 ** LEVEL * 256;
const pixel = (lat, lon) => [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(lat * DEG) + 1 / Math.cos(lat * DEG)) / Math.PI) / 2) * n];
const [x0, y0] = pixel(BOX.north + 0.012, BOX.west - 0.012).map(Math.floor), [x1, y1] = pixel(BOX.south - 0.012, BOX.east + 0.012).map(Math.ceil);
const tiles = new Map();
const wanted = [];
for (let tx = x0 >> 8; tx <= x1 >> 8; tx++) for (let ty = y0 >> 8; ty <= y1 >> 8; ty++) wanted.push([tx, ty]);
await Promise.all(wanted.map(async ([tx, ty]) => {
  const response = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${LEVEL}/${tx}/${ty}.png`);
  if (!response.ok) throw new Error(`terrain ${response.status}`);
  tiles.set(`${tx}/${ty}`, png(Buffer.from(await response.arrayBuffer())));
}));
const W = x1 - x0 + 1, H = y1 - y0 + 1;
let grid = new Float32Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) grid[y * W + x] = tiles.get(`${(x + x0) >> 8}/${(y + y0) >> 8}`)((x + x0) & 255, (y + y0) & 255);
const natural = grid;
const slide = (src, radius, f, dx, dy) => src.map((_, i) => {
  const x = i % W, y = (i / W) | 0;
  let v = src[i];
  for (let k = -radius; k <= radius; k++) v = f(v, src[Math.min(H - 1, Math.max(0, y + k * dy)) * W + Math.min(W - 1, Math.max(0, x + k * dx))]);
  return v;
});
const both = (src, radius, f) => slide(slide(src, radius, f, 1, 0), radius, f, 0, 1);
const RADIUS = 14;
grid = both(both(grid, RADIUS, Math.min), RADIUS, Math.max);
const blur = (src, radius) => {
  let out = src;
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 0], [0, 1]]) {
    const from = out;
    out = from.map((_, i) => {
      const x = i % W, y = (i / W) | 0;
      let s = 0;
      for (let k = -radius; k <= radius; k++) s += from[Math.min(H - 1, Math.max(0, y + k * dy)) * W + Math.min(W - 1, Math.max(0, x + k * dx))];
      return s / (2 * radius + 1);
    });
  }
  return out;
};
const opened = blur(grid, 6), soft = blur(natural, 1);
const ground = opened.map((h, i) => { const t = Math.min(1, Math.max(0, (h - 14) / 16)), w = t * t * (3 - 2 * t); return h + (soft[i] - h) * w; });
const [west, south] = project(BOX.south, BOX.west).map((v) => v - MARGIN), [east, north] = project(BOX.north, BOX.east).map((v) => v + MARGIN);
const cols = Math.ceil((east - west) / STEP) + 1, rows = Math.ceil((north - south) / STEP) + 1;
const heights = [];
for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
  const x = west + c * STEP, y = south + r * STEP;
  const [px, py] = pixel(ORIGIN[0] + y / R / DEG, ORIGIN[1] + x / (R * Math.cos(ORIGIN[0] * DEG)) / DEG);
  const u = px - x0 - 0.5, v = py - y0 - 0.5, i = Math.floor(v) * W + Math.floor(u), fu = u % 1, fv = v % 1;
  heights.push(Math.round(((ground[i] * (1 - fu) + ground[i + 1] * fu) * (1 - fv) + (ground[i + W] * (1 - fu) + ground[i + W + 1] * fu) * fv) * 10));
}
const ring = (b) => simplify(b.p, 0.4).flat().map((v) => Math.round(v * 10) / 10);
mkdirSync('src/game/city', { recursive: true });
writeFileSync('src/game/city/taipei.json', `${JSON.stringify({
  source: '© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright',
  date: source.osm3s.timestamp_osm_base.slice(0, 10), origin: ORIGIN, unit: UNIT,
  landmarks: Object.fromEntries(Object.entries(marks).map(([k, b]) => [k, ring(b)])),
  ground: { west: Math.round(west), south: Math.round(south), step: STEP, cols, rows, heights },
})}\n`);

const stats = (g) => { const s = [...g].sort((a, b) => a - b); return [0.05, 0.5, 0.75, 0.9, 0.99].map((q) => Math.round(s[(s.length * q) | 0] * 10) / 10).join(' / '); };
console.log({ outlines: buildings.length, parts: parts.length, dropped, estimated, drawnFromParts: replaced, solids: out.length, corners, bytes: data.length * 2 });
console.log('raw terrain 5/50/75/90/99 %', stats(natural), '| street level', stats(heights.map((h) => h / 10)), `| ${cols} x ${rows}`);
console.log('tallest', [...out].sort((a, b) => b.top - a.top).slice(0, 6).map((b) => `${b.name || b.id} ${b.top}`).join(', '));
