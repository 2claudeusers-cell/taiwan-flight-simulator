import {
  BoundingSphere, Cartesian3, ComponentDatatype, Geometry, GeometryAttribute, GeometryInstance, Material, MaterialAppearance,
  Primitive, PrimitiveType, Transforms,
} from 'cesium';
import type { GeometryAttributes, Scene } from 'cesium';
import { ShapeUtils, Vector2 } from 'three';
import { gradeTerrain, layoutPosition } from '../../game/airport/airports';
import type { AirportId } from '../../game/airport/airports';
import { LAYOUTS, distanceToPath } from '../../game/airport/layouts';
import type { Building, Layout } from '../../game/airport/layouts';
import { BRIDGE, bridgeOutline } from '../../game/airport/obstacles';

const EARTH_RADIUS = 6371000;
const enum Style { Roof, Glass, Cladding, Door, Concrete, Cab, Panel, Bridge }

type V3 = [number, number, number];

/** Collects flat faces. The texture coordinate carries metres along the wall, height and style. */
class Mesh {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly st: number[] = [];

  /** Corners run counter-clockwise seen from outside. `t` values are heights above the ground. */
  face(corners: V3[], st: [number, number][], style: Style) {
    const [a, b, c] = corners;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    for (let i = 1; i + 1 < corners.length; i++) {
      for (const k of [0, i, i + 1]) {
        this.position.push(...corners[k]);
        this.normal.push(n[0] / l, n[1] / l, n[2] / l);
        // Heights start at 100 so that foundations stay positive.
        this.st.push(st[k][0], style * 1000 + 100 + st[k][1]);
      }
    }
  }

  /** Vertical wall around a counter-clockwise ring; z0 and z1 are heights above `ground`. */
  walls(p: number[], ground: number, z0: number, z1: number, style: Style, skip = -1) {
    let s = 0;
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length;
      const l = Math.hypot(p[j] - p[i], p[j + 1] - p[i + 1]);
      if (i !== skip) this.wall([p[i], p[i + 1]], [p[j], p[j + 1]], ground, z0, z1, style, s);
      s += l;
    }
  }

  wall(a: number[], b: number[], ground: number, z0: number, z1: number, style: Style, s = 0) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.face(
      [[a[0], a[1], ground + z0], [b[0], b[1], ground + z0], [b[0], b[1], ground + z1], [a[0], a[1], ground + z1]],
      [[s, z0], [s + l, z0], [s + l, z1], [s, z1]], style,
    );
  }

  cap(p: number[], ground: number, z: number, style: Style, down = false) {
    const ring = Array.from({ length: p.length / 2 }, (_, i) => new Vector2(p[i * 2], p[i * 2 + 1]));
    for (const t of ShapeUtils.triangulateShape(ring, [])) {
      const corners = (down ? [t[0], t[2], t[1]] : t).map((i): V3 => [ring[i].x, ring[i].y, ground + z]);
      this.face(corners, corners.map((c) => [c[0] + c[1], z]), style);
    }
  }

  box(p: number[], ground: number, z0: number, z1: number, style: Style) {
    this.walls(p, ground, z0, z1, style);
    this.cap(p, ground, z1, Style.Roof);
    this.cap(p, ground, z0, Style.Panel, true);
  }

  /** Round section between two heights and radii. */
  cone(x: number, y: number, ground: number, z0: number, r0: number, z1: number, r1: number, style: Style) {
    const N = 20;
    const at = (i: number, r: number, z: number): V3 =>
      [x + r * Math.cos((i / N) * 2 * Math.PI), y + r * Math.sin((i / N) * 2 * Math.PI), ground + z];
    const arc = (2 * Math.PI * Math.max(r0, r1)) / N;
    for (let i = 0; i < N; i++) {
      this.face([at(i, r0, z0), at(i + 1, r0, z0), at(i + 1, r1, z1), at(i, r1, z1)],
        [[i * arc, z0], [(i + 1) * arc, z0], [(i + 1) * arc, z1], [i * arc, z1]], style);
    }
  }
}

/** Index of the wall that faces the aprons: where a hangar has its doors. */
function doorWall(b: Building, layout: Layout) {
  const paths = [...layout.taxiways, ...layout.stands].map((t) => t.p);
  let best = 0, score = Infinity;
  for (let i = 0; i < b.p.length; i += 2) {
    const j = (i + 2) % b.p.length;
    const l = Math.hypot(b.p[j] - b.p[i], b.p[j + 1] - b.p[i + 1]);
    if (l < 25) continue;
    const x = (b.p[i] + b.p[j]) / 2, y = (b.p[i + 1] + b.p[j + 1]) / 2;
    const d = Math.min(...paths.map((p) => distanceToPath(p, x, y)));
    if (d < score) [best, score] = [i, d];
  }
  return best;
}

function hangar(mesh: Mesh, b: Building, ground: number, layout: Layout) {
  const { p, height } = b;
  const door = doorWall(b, layout);
  const next = (door + 2) % p.length;
  mesh.walls(p, ground, -3, height, Style.Cladding, door);
  const [a, c] = [[p[door], p[door + 1]], [p[next], p[next + 1]]];
  const doorTop = height * 0.8;
  mesh.wall(a, c, ground, -3, doorTop, Style.Door);
  mesh.wall(a, c, ground, doorTop, height, Style.Panel);
  if (p.length !== 8) {
    mesh.cap(p, ground, height, Style.Roof);
    return;
  }
  // Barrel roof from front to back over a rectangular hall.
  const q = (k: number) => [p[(door + k * 2) % 8], p[(door + k * 2) % 8 + 1]];
  const [f0, f1, r1, r0] = [q(0), q(1), q(2), q(3)];
  const rise = Math.hypot(f1[0] - f0[0], f1[1] - f0[1]) * 0.09;
  const at = (from: number[], to: number[], t: number): V3 =>
    [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, ground + height + rise * Math.sin(Math.PI * t)];
  const N = 10;
  for (let i = 0; i < N; i++) {
    const [t0, t1] = [i / N, (i + 1) / N];
    const [A, B, C, D] = [at(f0, f1, t0), at(f0, f1, t1), at(r0, r1, t1), at(r0, r1, t0)];
    const depth = Math.hypot(D[0] - A[0], D[1] - A[1]);
    mesh.face([A, B, C, D], [[0, height], [0, height], [depth, height], [depth, height]], Style.Roof);
    const base = (v: V3): V3 => [v[0], v[1], ground + height];
    mesh.face([base(A), base(B), B, A], [[0, height], [1, height], [1, height + 1], [0, height + 1]], Style.Panel);
    mesh.face([base(C), base(D), D, C], [[0, height], [1, height], [1, height + 1], [0, height + 1]], Style.Panel);
  }
}

function tower(mesh: Mesh, b: Building, ground: number) {
  let x = 0, y = 0;
  const n = b.p.length / 2;
  for (let i = 0; i < b.p.length; i += 2) {
    x += b.p[i] / n;
    y += b.p[i + 1] / n;
  }
  const h = b.height;
  mesh.cone(x, y, ground, -3, 11, 5, 11, Style.Panel);
  mesh.cone(x, y, ground, 5, 11, 5.1, 0.1, Style.Roof);
  mesh.cone(x, y, ground, 5, 6, h * 0.76, 5, Style.Concrete);
  mesh.cone(x, y, ground, h * 0.76, 5, h * 0.82, 9, Style.Panel);
  mesh.cone(x, y, ground, h * 0.82, 9, h * 0.86, 9, Style.Panel);
  mesh.cone(x, y, ground, h * 0.86, 8, h * 0.94, 9.2, Style.Cab);
  mesh.cone(x, y, ground, h * 0.94, 9.6, h * 0.96, 9.6, Style.Panel);
  mesh.cone(x, y, ground, h * 0.96, 9.6, h * 0.97, 0.1, Style.Roof);
  mesh.cone(x, y, ground, h * 0.96, 0.25, h * 1.1, 0.1, Style.Concrete);
}

function build(id: AirportId, layout: Layout): Mesh {
  const mesh = new Mesh();
  // The mesh is flat, so its ground follows the curve of the earth explicitly.
  const groundAt = (x: number, y: number) => {
    const { lat, lon } = layoutPosition(id, x, y);
    return gradeTerrain(lat, lon, 0) - (x * x + y * y) / (2 * EARTH_RADIUS);
  };
  for (const b of layout.buildings) {
    const ground = groundAt(b.p[0], b.p[1]);
    if (b.kind === 'hangar') hangar(mesh, b, ground, layout);
    else if (b.kind === 'tower') tower(mesh, b, ground);
    else {
      mesh.walls(b.p, ground, -3, 0.6, Style.Concrete);
      mesh.walls(b.p, ground, 0.6, b.height - 1.5, Style.Glass);
      mesh.walls(b.p, ground, b.height - 1.5, b.height, Style.Panel);
      mesh.cap(b.p, ground, b.height - 0.4, Style.Roof);
    }
  }
  for (const p of layout.bridges) {
    const ground = groundAt(p[0], p[1]);
    for (let i = 0; i + 3 < p.length; i += 2) {
      mesh.box(bridgeOutline(p[i], p[i + 1], p[i + 2], p[i + 3]), ground, BRIDGE.bottom, BRIDGE.top, Style.Bridge);
    }
    // Leg under the end that is away from the terminal, whichever way the line was drawn.
    const near = (x: number, y: number) => Math.min(...layout.buildings.map((b) => distanceToPath(b.p, x, y)));
    const n = p.length;
    const outer = near(p[0], p[1]) > near(p[n - 2], p[n - 1]) ? [p[0], p[1], p[2], p[3]] : [p[n - 2], p[n - 1], p[n - 4], p[n - 3]];
    const l = Math.hypot(outer[2] - outer[0], outer[3] - outer[1]) || 1;
    const x = outer[0] + ((outer[2] - outer[0]) / l) * Math.min(3, l / 2), y = outer[1] + ((outer[3] - outer[1]) / l) * Math.min(3, l / 2);
    mesh.cone(x, y, ground, -1, 0.45, BRIDGE.bottom, 0.45, Style.Concrete);
  }
  return mesh;
}

// Colours and window patterns come from the wall coordinates, so no textures are needed.
// GLSL here has no block comments: Cesium's preprocessor cannot handle one-line ones.
export const PATTERNS = `
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float bar(float x, float period, float width) {
  float w = max(fwidth(x), 0.001);
  float d = abs(fract(x / period + 0.5) - 0.5) * period;
  float line = 1.0 - smoothstep(width * 0.5 - w * 0.5, width * 0.5 + w * 0.5, d);
  return mix(line, width / period, smoothstep(period * 0.35, period * 0.9, w));
}`;

const SURFACE = `${PATTERNS}
czm_material czm_getMaterial(czm_materialInput i) {
  czm_material m = czm_getDefaultMaterial(i);
  float style = floor(i.st.y / 1000.0);
  float h = i.st.y - style * 1000.0 - 100.0;
  float s = i.st.x;
  float facing = abs(dot(normalize(i.normalEC), normalize(i.positionToEyeEC)));
  vec3 sky = mix(vec3(0.30, 0.37, 0.42), vec3(0.72, 0.80, 0.86), pow(1.0 - facing, 1.5));
  vec3 warm = vec3(1.0, 0.80, 0.52);
  vec3 c = vec3(0.60, 0.61, 0.61);
  vec3 glow = vec3(0.0);
  if (style < 0.5) {
    c = vec3(0.62, 0.63, 0.63) * (1.0 - 0.18 * bar(s, 6.0, 0.25));
  } else if (style < 1.5) {
    float frame = max(bar(s, 3.0, 0.16), bar(h, 4.5, 0.7));
    float lit = step(0.25, hash(floor(vec2(s / 3.0, h / 4.5)))) * 0.75 + 0.25;
    c = mix(sky, vec3(0.70, 0.71, 0.71), frame);
    glow = warm * 0.62 * lit * (1.0 - frame);
  } else if (style < 2.5) {
    c = mix(vec3(0.70, 0.72, 0.73), vec3(0.55, 0.57, 0.59), bar(s, 1.2, 0.35));
    c = mix(c, vec3(0.20, 0.33, 0.45), 1.0 - step(2.5, h));
  } else if (style < 3.5) {
    c = mix(vec3(0.60, 0.64, 0.67), vec3(0.30, 0.33, 0.36), max(bar(s, 12.0, 0.5), bar(h, 6.0, 0.15)));
    glow = warm * 0.30 * bar(h - 9.0, 24.0, 1.6) * (1.0 - bar(s, 12.0, 0.5));
  } else if (style < 4.5) {
    c = vec3(0.60, 0.59, 0.56) * (1.0 - 0.15 * bar(h, 4.0, 0.1));
  } else if (style < 5.5) {
    float frame = bar(s, 2.9, 0.14);
    c = mix(sky * vec3(0.55, 0.75, 0.75), vec3(0.75), frame);
    glow = vec3(0.35, 0.55, 0.60) * 0.35 * (1.0 - frame);
  } else if (style < 6.5) {
    c = vec3(0.78, 0.79, 0.79);
  } else {
    float window = step(5.0, h) * step(h, 6.3) * (1.0 - bar(s, 2.0, 0.2));
    c = mix(vec3(0.76, 0.77, 0.77), sky * 0.8, window);
    glow = warm * 0.55 * window;
  }
  m.diffuse = c * daylight;
  m.emission = glow * night;
  m.specular = direct;
  return m;
}`;

export const FRAGMENT = `
in vec3 v_positionEC;
in vec3 v_normalEC;
in vec2 v_st;
void main() {
  czm_materialInput i;
  i.normalEC = normalize(v_normalEC);
  i.positionToEyeEC = -v_positionEC;
  i.st = v_st;
  czm_material m = czm_getMaterial(i);
  float sun = max(dot(i.normalEC, czm_lightDirectionEC), 0.0);
  vec3 colour = m.diffuse * (0.62 + 0.55 * m.specular * sun) + m.emission;
  out_FragColor = czm_gammaCorrect(vec4(colour, 1.0));
}`;

/** Terminals, hangars, towers and passenger bridges, one draw call per airport. */
export class AirportBuildings {
  private readonly material = new Material({
    fabric: { uniforms: { daylight: 1, direct: 1, night: 0 }, source: SURFACE },
    translucent: false,
  });

  constructor(scene: Scene) {
    for (const [id, layout] of Object.entries(LAYOUTS) as [AirportId, Layout][]) {
      const mesh = build(id, layout);
      const attribute = (values: Float32Array | Float64Array, componentsPerAttribute: number, componentDatatype: ComponentDatatype) =>
        new GeometryAttribute({ values, componentsPerAttribute, componentDatatype });
      const [lat, lon] = layout.origin;
      scene.primitives.add(new Primitive({
        geometryInstances: new GeometryInstance({
          geometry: new Geometry({
            attributes: {
              position: attribute(new Float64Array(mesh.position), 3, ComponentDatatype.DOUBLE),
              normal: attribute(new Float32Array(mesh.normal), 3, ComponentDatatype.FLOAT),
              st: attribute(new Float32Array(mesh.st), 2, ComponentDatatype.FLOAT),
            } as unknown as GeometryAttributes,
            primitiveType: PrimitiveType.TRIANGLES,
            boundingSphere: BoundingSphere.fromVertices(mesh.position),
          }),
        }),
        modelMatrix: Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lon, lat)),
        appearance: new MaterialAppearance({
          material: this.material, translucent: false, closed: false, fragmentShaderSource: FRAGMENT,
        }),
        asynchronous: false,
        // Compression would squeeze the coordinates into 0..1.
        compressVertices: false,
      }));
    }
  }

  /** Overall brightness, share of direct sun, and how much of the interior lighting shows. */
  setLight(daylight: number, direct: number, night: number) {
    Object.assign(this.material.uniforms, { daylight, direct, night });
  }
}
