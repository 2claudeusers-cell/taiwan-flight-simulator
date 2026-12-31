import {
  BoundingSphere, Cartesian3, Color, ComponentDatatype, Geometry, GeometryAttribute, GeometryInstance, Material,
  MaterialAppearance, NearFarScalar, PointPrimitiveCollection, Primitive, PrimitiveType, Transforms,
} from 'cesium';
import type { GeometryAttributes, Scene } from 'cesium';
import { ShapeUtils, Vector2 } from 'three';
import { gradeTerrain } from '../../game/airport/airports';
import { insidePolygon } from '../../game/airport/layouts';
import { City, Kind } from '../../game/city/city';
import type { Solid } from '../../game/city/city';
import { fromCity, toCity } from '../../game/city/ground';
import { TIERS } from '../../game/city/landmarks';
import type { Finish } from '../../game/city/landmarks';
import { FRAGMENT, PATTERNS } from './AirportBuildings';

/** Side of a square of buildings that is drawn, hidden and culled together (m). */
const CHUNK = 650;
/** Buildings above this height stay visible at any distance. */
const TALL = 24;
const WIDE = 1800;
/** Time spent on new geometry per frame (ms): behind the loading screen, and in flight. */
const BUDGET = { loading: 80, flying: 4 };
const FOUNDATION = 4;
// The game's metres are measured on a sphere, Cesium's on the ellipsoid; the difference at this latitude.
const SCALE_X = 6381.9 / 6371, SCALE_Y = 6346.5 / 6371;

/** Rows of the surface shader. */
const ROOF = 0, TIN = 6, JADE = 7, METAL = 8, DOME = 9, PLAIN = 10, STEEL = 11;
const FINISH: Record<Finish, number> = { jade: JADE, metal: METAL, dome: DOME, stone: Kind.Public };

/** Indexed faces; the texture coordinate carries metres along the wall, height, style and seed. */
class Mesh {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly st: number[] = [];
  readonly index: number[] = [];

  constructor(private readonly x0: number, private readonly y0: number) {}

  private vertex(x: number, y: number, z: number, n: number[], s: number, t: number) {
    this.position.push((x - this.x0) * SCALE_X, (y - this.y0) * SCALE_Y, z);
    this.normal.push(n[0], n[1], n[2]);
    this.st.push(s, t);
  }

  /** Walls between two outlines with matching corners, counter-clockwise seen from above. */
  walls(lower: number[], upper: number[], ground: number, z0: number, z1: number, style: number, seed: number) {
    let s = 0;
    for (let i = 0; i < lower.length; i += 2) {
      const j = (i + 2) % lower.length;
      const dx = lower[j] - lower[i], dy = lower[j + 1] - lower[i + 1];
      const l = Math.hypot(dx, dy);
      if (l < 0.05) continue;
      const lean = ((upper[i] - lower[i]) * dy - (upper[i + 1] - lower[i + 1]) * dx) / l / (z1 - z0);
      const k = Math.hypot(1, lean);
      const n = [dy / l / k, -dx / l / k, -lean / k];
      const at = this.position.length / 3, u = seed * 2000, t = style * 1000 + 100;
      this.vertex(lower[i], lower[i + 1], ground + z0, n, u + s, t + z0);
      this.vertex(lower[j], lower[j + 1], ground + z0, n, u + s + l, t + z0);
      this.vertex(upper[j], upper[j + 1], ground + z1, n, u + s + l, t + z1);
      this.vertex(upper[i], upper[i + 1], ground + z1, n, u + s, t + z1);
      this.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
      s += l;
    }
  }

  cap(p: number[], ground: number, z: number, style: number, seed: number) {
    const ring = Array.from({ length: p.length / 2 }, (_, i) => new Vector2(p[i * 2], p[i * 2 + 1]));
    const at = this.position.length / 3;
    for (const v of ring) this.vertex(v.x, v.y, ground + z, [0, 0, 1], seed * 2000 + ((v.x + v.y) % 900) + 900, style * 1000 + 100 + z);
    for (const [a, b, c] of ShapeUtils.triangulateShape(ring, [])) this.index.push(at + a, at + b, at + c);
  }
}

function addSolid(mesh: Mesh, b: Solid) {
  let low = Infinity, sum = 0;
  for (let i = 0; i < b.p.length; i += 2) {
    const { lat, lon } = fromCity(b.p[i], b.p[i + 1]);
    const h = gradeTerrain(lat, lon, 0);
    low = Math.min(low, h);
    sum += h;
  }
  const ground = sum / (b.p.length / 2);
  mesh.walls(b.p, b.p, ground, b.bottom > 0 ? b.bottom : low - ground - FOUNDATION, b.top, b.kind, b.seed);
  // Sheet metal roofs are common on low blocks, rare on towers.
  const tin = b.kind === Kind.Industrial || (b.top < 26 && b.kind <= Kind.Apartments && b.seed % 5 < 2);
  mesh.cap(b.p, ground, b.top, tin ? TIN : ROOF, b.seed);
  if (b.kind !== Kind.Industrial) addRoofline(mesh, b, ground);
}

/**
 * Stair heads, plant rooms and water tanks, so that roofs are not bare slabs. OpenStreetMap does
 * not record them: they are typical, not real, and too small to matter for collisions.
 */
function addRoofline(mesh: Mesh, b: Solid, ground: number) {
  const size = area(b.p);
  if (size < 60 || b.top < 8) return;
  const n = b.p.length / 2;
  let cx = 0, cy = 0, long = 0, ux = 1, uy = 0;
  for (let i = 0; i < b.p.length; i += 2) {
    const j = (i + 2) % b.p.length;
    cx += b.p[i] / n;
    cy += b.p[i + 1] / n;
    const dx = b.p[j] - b.p[i], dy = b.p[j + 1] - b.p[i + 1], l = Math.hypot(dx, dy);
    if (l > long) [long, ux, uy] = [l, dx / l, dy / l];
  }
  if (!insidePolygon(b.p, cx, cy)) return;
  const random = (k: number) => {
    const v = Math.sin(cx * 12.9898 + cy * 78.233 + k * 37.7) * 43758.5453;
    return v - Math.floor(v);
  };
  let base = b.top;
  // Towers step back before their top.
  if (b.top > 55 && size > 350) {
    const inner = b.p.map((v, i) => (i % 2 ? cy + (v - cy) * 0.74 : cx + (v - cx) * 0.74));
    base += 3 + 3 * random(1);
    mesh.walls(inner, inner, ground, b.top, base, PLAIN, b.seed);
    mesh.cap(inner, ground, base, ROOF, b.seed);
  }
  const across = Math.min(14, Math.max(3, Math.sqrt(size) * 0.3));
  const shift = (random(2) - 0.5) * long * 0.35;
  const at = (s: number, t: number) => [cx + ux * s - uy * t, cy + uy * s + ux * t];
  const block = [[-0.5, -0.36], [0.5, -0.36], [0.5, 0.36], [-0.5, 0.36]].flatMap(([s, t]) => at(shift + s * across, t * across));
  if ([0, 2, 4, 6].some((i) => !insidePolygon(b.p, block[i], block[i + 1]))) return;
  const top = base + (b.top > 30 ? 3.6 : 2.6);
  mesh.walls(block, block, ground, base, top, PLAIN, b.seed);
  mesh.cap(block, ground, top, b.seed % 3 ? ROOF : TIN, b.seed);
  if (b.kind > Kind.Apartments || random(3) > 0.6) return;
  const [tx, ty] = at(shift + across * 0.2, 0);
  const tank = Array.from({ length: 6 }, (_, i) => [tx + 0.85 * Math.cos((i * Math.PI) / 3), ty + 0.85 * Math.sin((i * Math.PI) / 3)]).flat();
  mesh.walls(tank, tank, ground, top, top + 1.8, STEEL, b.seed);
  mesh.cap(tank, ground, top + 1.8, STEEL, b.seed);
}

const area = (p: number[]) => {
  let s = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    s += p[i] * p[j + 1] - p[j] * p[i + 1];
  }
  return s / 2;
};

// GLSL here has no block comments: Cesium's preprocessor cannot handle one-line ones.
const SURFACE = `${PATTERNS}
vec3 tile(float k) {
  if (k < 0.24) return vec3(0.66, 0.64, 0.60);
  if (k < 0.42) return vec3(0.60, 0.54, 0.47);
  if (k < 0.56) return vec3(0.55, 0.47, 0.42);
  if (k < 0.72) return vec3(0.58, 0.59, 0.60);
  if (k < 0.88) return vec3(0.71, 0.70, 0.67);
  return vec3(0.46, 0.44, 0.42);
}
czm_material czm_getMaterial(czm_materialInput i) {
  czm_material m = czm_getDefaultMaterial(i);
  float style = floor(i.st.y / 1000.0);
  float h = i.st.y - style * 1000.0 - 100.0;
  float seed = floor(i.st.x / 2000.0);
  float s = i.st.x - seed * 2000.0;
  float r1 = hash(vec2(seed, 3.0)), r2 = hash(vec2(seed, 11.0));
  float facing = abs(dot(normalize(i.normalEC), normalize(i.positionToEyeEC)));
  vec3 sky = mix(vec3(0.20, 0.25, 0.29), vec3(0.66, 0.75, 0.82), pow(1.0 - facing, 1.5));
  vec3 c = vec3(0.6), glow = vec3(0.0);
  float pane = 0.0, share = 0.4;
  float wide = 3.0, high = 3.2;
  if (style < 0.5) {
    c = vec3(0.47, 0.47, 0.46) * (0.85 + 0.3 * r1) * (1.0 - 0.12 * bar(s, 7.0, 0.3));
  } else if (style < 2.5) {
    wide = 2.6 + 1.4 * r2;
    pane = (1.0 - bar(s, wide, wide * (0.42 + 0.2 * r1))) * (1.0 - bar(h, high, 1.7));
    c = mix(tile(r1), vec3(0.16, 0.18, 0.20) + 0.25 * sky, pane);
    c *= 1.0 - 0.25 * bar(h - 0.3, high, 0.35);
    share = 0.38;
  } else if (style < 3.5) {
    high = 3.8;
    wide = 1.5 + 1.5 * r1;
    pane = (1.0 - bar(h, high, 0.6 + 1.0 * r2)) * (1.0 - bar(s, wide, 0.16));
    c = mix(mix(tile(r2), vec3(0.62, 0.64, 0.66), 0.5), sky * mix(vec3(0.78, 0.92, 0.95), vec3(0.95, 0.95, 0.98), r2), pane);
    share = 0.5;
  } else if (style < 4.5) {
    high = 3.6;
    pane = (1.0 - bar(s, 3.2, 1.3)) * (1.0 - bar(h, high, 1.6));
    c = mix(vec3(0.66, 0.64, 0.61), sky * 0.7, pane);
    share = 0.3;
  } else if (style < 5.5) {
    pane = bar(h - 4.0, 60.0, 1.2) * (1.0 - bar(s, 3.0, 0.4));
    c = mix(vec3(0.56, 0.58, 0.60) * (1.0 - 0.15 * bar(s, 1.0, 0.3)), sky * 0.7, pane);
    share = 0.2;
  } else if (style < 6.5) {
    c = r2 < 0.35 ? vec3(0.52, 0.53, 0.54) : r2 < 0.6 ? vec3(0.30, 0.42, 0.36) : r2 < 0.82 ? vec3(0.33, 0.42, 0.52) : vec3(0.50, 0.30, 0.25);
    c *= 1.0 - 0.18 * bar(s, 1.4, 0.4);
  } else if (style < 7.5) {
    high = 4.2;
    wide = 1.8;
    pane = (1.0 - bar(h, high, 0.9)) * (1.0 - bar(s, wide, 0.18));
    c = mix(vec3(0.42, 0.52, 0.50), sky * vec3(0.62, 0.90, 0.84), pane);
    share = 0.55;
  } else if (style < 8.5) {
    c = vec3(0.60, 0.65, 0.65);
    glow = vec3(0.55, 0.62, 0.60) * 0.35;
  } else if (style < 9.5) {
    c = vec3(0.72, 0.73, 0.74) * (1.0 - 0.12 * bar(s, 9.0, 0.5));
  } else if (style < 10.5) {
    c = mix(tile(r1), vec3(0.62), 0.5);
  } else {
    c = mix(vec3(0.50, 0.53, 0.56), sky, 0.45);
  }
  if (style > 0.5) {
    // Single lit windows only while they are larger than a pixel, otherwise their average.
    vec2 cell = floor(vec2(s / wide + 0.5, h / high + 0.5));
    float blur = smoothstep(0.35, 0.9, max(fwidth(s) / wide, fwidth(h) / high));
    float on = mix(step(1.0 - share, hash(cell + seed * 7.0)), share, blur);
    float tint = mix(hash(cell * 1.7 + seed), 0.5, blur);
    // No two windows, balconies or tiled bays weather alike.
    float bay = mix(hash(vec2(cell.x, seed)), 0.5, blur), floorTone = mix(hash(vec2(seed, cell.y + 40.0)), 0.5, blur);
    c *= (0.84 + 0.32 * bay) * (0.93 + 0.14 * floorTone) * mix(1.0, 0.7 + 0.6 * tint, pane);
    glow += mix(vec3(1.0, 0.72, 0.42), vec3(0.80, 0.88, 1.0), tint * 0.8) * 0.5 * pane * on;
    // Street light on the lowest floors by night, less sky light there by day.
    glow += vec3(1.0, 0.66, 0.36) * c * 0.42 * exp(-max(h, 0.0) / 7.0);
    c *= mix(0.68, 1.0, smoothstep(0.0, 16.0, h));
  }
  m.diffuse = c * 1.3 * daylight;
  m.emission = glow * night;
  m.specular = direct;
  return m;
}`;

interface Chunk {
  x: number;
  y: number;
  low: Solid[];
  high: Solid[];
  /** Built geometry; null until its turn comes. */
  lowPart: Primitive | null;
  highPart: Primitive | null;
  built: boolean;
}

/** The buildings of central Taipei in squares, each with a low part that disappears at a distance. */
export class CityBuildings {
  /** Distance up to which low buildings are drawn (m). */
  detail = 6500;
  loading = true;
  private chunks: Chunk[] | null = null;
  private pending: Chunk[] = [];
  private readonly beacons: PointPrimitiveCollection;
  private readonly material = new Material({
    fabric: { uniforms: { daylight: 1, direct: 1, night: 0 }, source: SURFACE },
    translucent: false,
  });

  constructor(private readonly scene: Scene, private readonly city: City) {
    this.beacons = scene.primitives.add(new PointPrimitiveCollection());
  }

  setLight(daylight: number, direct: number, night: number) {
    Object.assign(this.material.uniforms, { daylight, direct, night });
  }

  /** True once everything needed near this position is on screen. */
  settled(lat: number, lon: number): boolean {
    return City.distance(lat, lon) > 15000 || this.city.failed || (this.chunks !== null && !this.pending.length);
  }

  private split(solids: Solid[]): Chunk[] {
    const map = new Map<string, Chunk>();
    for (const b of solids) {
      const cx = Math.floor(b.p[0] / CHUNK), cy = Math.floor(b.p[1] / CHUNK);
      let chunk = map.get(`${cx},${cy}`);
      if (!chunk) {
        chunk = { x: (cx + 0.5) * CHUNK, y: (cy + 0.5) * CHUNK, low: [], high: [], lowPart: null, highPart: null, built: false };
        map.set(`${cx},${cy}`, chunk);
      }
      (b.top >= TALL || area(b.p) > WIDE ? chunk.high : chunk.low).push(b);
    }
    return [...map.values()];
  }

  private primitive(mesh: Mesh, x: number, y: number): Primitive | null {
    if (!mesh.index.length) return null;
    const attribute = (values: Float32Array | Float64Array, componentsPerAttribute: number, componentDatatype: ComponentDatatype) =>
      new GeometryAttribute({ values, componentsPerAttribute, componentDatatype });
    const { lat, lon } = fromCity(x, y);
    const count = mesh.position.length / 3;
    return this.scene.primitives.add(new Primitive({
      geometryInstances: new GeometryInstance({
        geometry: new Geometry({
          attributes: {
            position: attribute(new Float64Array(mesh.position), 3, ComponentDatatype.DOUBLE),
            normal: attribute(new Float32Array(mesh.normal), 3, ComponentDatatype.FLOAT),
            st: attribute(new Float32Array(mesh.st), 2, ComponentDatatype.FLOAT),
          } as unknown as GeometryAttributes,
          indices: count > 65535 ? new Uint32Array(mesh.index) : new Uint16Array(mesh.index),
          primitiveType: PrimitiveType.TRIANGLES,
          boundingSphere: BoundingSphere.fromVertices(mesh.position),
        }),
      }),
      modelMatrix: Transforms.eastNorthUpToFixedFrame(Cartesian3.fromRadians(lon, lat)),
      appearance: new MaterialAppearance({
        material: this.material, translucent: false, closed: true, fragmentShaderSource: FRAGMENT,
      }),
      asynchronous: false,
      allowPicking: false,
      compressVertices: false,
    }));
  }

  private build(chunk: Chunk) {
    const make = (solids: Solid[]) => {
      const mesh = new Mesh(chunk.x, chunk.y);
      for (const b of solids) addSolid(mesh, b);
      return this.primitive(mesh, chunk.x, chunk.y);
    };
    chunk.lowPart = make(chunk.low);
    chunk.highPart = make(chunk.high);
    chunk.built = true;
    chunk.low = [];
    chunk.high = [];
  }

  /** One red light per tower, on its highest part. */
  private buildBeacons(solids: Solid[]) {
    const lit: number[][] = [];
    for (const b of solids.filter((v) => v.top >= 90).sort((v, w) => w.top - v.top)) {
      let x = 0, y = 0;
      for (let i = 0; i < b.p.length; i += 2) {
        x += (b.p[i] * 2) / b.p.length;
        y += (b.p[i + 1] * 2) / b.p.length;
      }
      if (lit.some((l) => Math.hypot(l[0] - x, l[1] - y) < 60)) continue;
      lit.push([x, y]);
      this.beacon(x, y, b.top);
    }
  }

  private buildLandmarks() {
    const [x0, y0] = [TIERS[0].lower[0], TIERS[0].lower[1]];
    const mesh = new Mesh(x0, y0);
    for (const t of TIERS) {
      const { lat, lon } = fromCity(t.lower[0], t.lower[1]);
      const ground = gradeTerrain(lat, lon, 0);
      mesh.walls(t.lower, t.upper, ground, t.z0 || -FOUNDATION, t.z1, FINISH[t.finish], 5);
      if (t.finish !== 'dome') mesh.cap(t.upper, ground, t.z1, ROOF, 5);
      // The flared floors overhang, so their undersides show.
      if (t.z0 > 0 && t.finish === 'metal') {
        const down = t.lower.flatMap((_, i, p) => (i % 2 ? [] : [p[p.length - 2 - i], p[p.length - 1 - i]]));
        mesh.cap(down, ground, t.z0, METAL, 5);
      }
    }
    this.primitive(mesh, x0, y0);
    const top = TIERS.reduce((a, t) => (t.z1 > a.z1 ? t : a));
    this.beacon(top.upper[0], top.upper[1], top.z1);
  }

  private beacon(x: number, y: number, z: number) {
    const { lat, lon } = fromCity(x, y);
    this.beacons.add({
      position: Cartesian3.fromRadians(lon, lat, gradeTerrain(lat, lon, 0) + z + 2),
      // Deliberately faint: the city's windows should stand out, not these.
      color: Color.fromCssColorString('#c43a2c'), pixelSize: 3.5,
      scaleByDistance: new NearFarScalar(300, 1.1, 8000, 0.5), translucencyByDistance: new NearFarScalar(500, 0.7, 9000, 0),
    });
  }

  /** Builds a little of what is missing and shows what is near enough. */
  update(lat: number, lon: number, visibility: number, dark: boolean) {
    this.beacons.show = dark;
    if (!this.chunks) {
      if (!this.city.solids) return;
      this.chunks = this.split(this.city.solids);
      this.pending = [...this.chunks];
      this.buildLandmarks();
      this.buildBeacons(this.city.solids);
    }
    const [x, y] = toCity(lat, lon);
    const distance = (c: Chunk) => Math.max(0, Math.hypot(c.x - x, c.y - y) - CHUNK * 0.7);
    if (this.pending.length) {
      this.pending.sort((a, b) => distance(b) - distance(a));
      const until = performance.now() + (this.loading ? BUDGET.loading : BUDGET.flying);
      do this.build(this.pending.pop()!); while (this.pending.length && performance.now() < until);
    }
    for (const c of this.chunks) {
      const d = distance(c), clear = d < visibility * 1.5;
      if (c.lowPart) c.lowPart.show = clear && d < this.detail;
      if (c.highPart) c.highPart.show = clear;
    }
  }
}
