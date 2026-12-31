/**
 * Procedural aircraft surfaces. Model axes: x right, y up, z aft (nose toward -z), metres.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Group, LatheGeometry, Mesh, Vector2, Vector3 } from 'three';
import type { Material } from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Fuselage cross-section: a superellipse with separate upper and lower heights. */
export interface Station {
  z: number;
  /** Centre height. */
  y: number;
  /** Half width, height above centre, depth below centre. */
  w: number;
  top: number;
  bottom: number;
  /** 2 is an ellipse, higher is boxier. */
  n?: number;
}

type Numeric = Required<Station>;

function sampleStations(stations: Station[], z: number): Numeric {
  let i = 0;
  while (i < stations.length - 2 && z > stations[i + 1].z) i++;
  const a = stations[i], b = stations[i + 1];
  const h = b.z - a.z;
  const t = Math.min(1, Math.max(0, (z - a.z) / h));
  const before = stations[i - 1] ?? a, after = stations[i + 2] ?? b;
  const value = (s: Station, k: keyof Station) => s[k] ?? 2;
  const out = { z } as Numeric;
  for (const k of ['y', 'w', 'top', 'bottom', 'n'] as const) {
    const va = value(a, k), vb = value(b, k);
    const slope = (vb - va) / h;
    const sa = before === a ? slope : (va - value(before, k)) / (a.z - before.z);
    const sb = after === b ? slope : (value(after, k) - vb) / (after.z - b.z);
    // Monotone cubic: no overshoot, so skins never bulge between stations.
    const tangent = (p: number, q: number) => (p * q <= 0 ? 0 : (2 * p * q) / (p + q));
    const ma = (before === a ? slope : tangent(sa, slope)) * h;
    const mb = (after === b ? slope : tangent(slope, sb)) * h;
    const t2 = t * t, t3 = t2 * t;
    out[k] = (2 * t3 - 3 * t2 + 1) * va + (t3 - 2 * t2 + t) * ma + (3 * t2 - 2 * t3) * vb + (t3 - t2) * mb;
  }
  return out;
}

/** Point on a section. phi runs 0 = keel, PI/2 = right, PI = top, 3PI/2 = left. */
function sectionPoint(s: Numeric, phi: number): [number, number, number] {
  const sx = Math.sin(phi), sy = -Math.cos(phi);
  const e = 2 / s.n;
  const x = s.w * Math.sign(sx) * Math.abs(sx) ** e;
  const y = s.y + (sy > 0 ? s.top : s.bottom) * Math.sign(sy) * Math.abs(sy) ** e;
  return [x, y, s.z];
}

export interface LoftOptions {
  /** Faces for which this returns true go into `glass` instead of `skin`. */
  isGlass?: (z: number, phi: number) => boolean;
  /** Exact z positions that must be mesh lines, e.g. window edges. */
  lines?: number[];
  around?: number;
  along?: number;
  /** Only build this stretch of the fuselage. */
  range?: [number, number];
  /** Moves the surface inward (m), for cabin linings. */
  inset?: number;
}

export function loftFuselage(stations: Station[], options: LoftOptions = {}) {
  const around = options.around ?? 64;
  const along = options.along ?? 90;
  const z0 = stations[0].z, z1 = stations[stations.length - 1].z;
  const zs = new Set<number>([...stations.map((s) => s.z), ...(options.lines ?? [])]);
  // Denser towards the nose, where curvature is highest.
  for (let i = 0; i <= along; i++) zs.add(z0 + (z1 - z0) * (i / along) ** 1.35);
  const rows = [...zs].sort((a, b) => a - b).filter((z, i, all) => i === 0 || z - all[i - 1] > 1e-4)
    .filter((z) => !options.range || (z >= options.range[0] && z <= options.range[1]));
  const inset = options.inset ?? 0;

  const positions: number[] = [];
  const uvs: number[] = [];
  for (const z of rows) {
    const s = sampleStations(stations, z);
    s.w -= inset;
    s.top -= inset;
    s.bottom -= inset;
    for (let j = 0; j <= around; j++) {
      positions.push(...sectionPoint(s, (j / around) * 2 * Math.PI));
      uvs.push((z - z0) / (z1 - z0), j / around);
    }
  }
  const skin: number[] = [];
  const glass: number[] = [];
  const stride = around + 1;
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < around; j++) {
      const a = i * stride + j, b = a + 1, c = a + stride, d = c + 1;
      const target = options.isGlass?.((rows[i] + rows[i + 1]) / 2, ((j + 0.5) / around) * 2 * Math.PI) ? glass : skin;
      target.push(a, b, c, b, d, c);
    }
  }
  const make = (index: number[]) => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
    g.setIndex(index);
    return g;
  };
  const whole = make([...skin, ...glass]);
  whole.computeVertexNormals();
  const normal = whole.getAttribute('normal');
  const n = new Vector3(), m = new Vector3();
  for (let i = 0; i < rows.length; i++) {
    const first = i * stride, last = first + around;
    n.fromBufferAttribute(normal, first).add(m.fromBufferAttribute(normal, last)).normalize();
    normal.setXYZ(first, n.x, n.y, n.z);
    normal.setXYZ(last, n.x, n.y, n.z);
  }
  const skinGeometry = make(skin), glassGeometry = make(glass);
  skinGeometry.setAttribute('normal', normal);
  glassGeometry.setAttribute('normal', normal);
  return { skin: skinGeometry, glass: glassGeometry };
}

/** Wing section: span position, height, leading-edge z, chord and thickness ratio. */
export interface WingSection {
  span: number;
  y: number;
  z: number;
  chord: number;
  t: number;
}

export type WingKind = 'right' | 'left' | 'fin';

function sectionAt(sections: WingSection[], span: number): WingSection {
  let i = 0;
  while (i < sections.length - 2 && span > sections[i + 1].span) i++;
  const a = sections[i], b = sections[i + 1];
  const f = (span - a.span) / (b.span - a.span);
  const mix = (k: keyof WingSection) => a[k] + (b[k] - a[k]) * f;
  return { span, y: mix('y'), z: mix('z'), chord: mix('chord'), t: mix('t') };
}

const thickness = (x: number, t: number) =>
  5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);

function camberLine(x: number, camber: number) {
  const p = 0.4;
  return x < p ? (camber / (p * p)) * (2 * p * x - x * x) : (camber / (1 - p) ** 2) * (1 - 2 * p + 2 * p * x - x * x);
}

const place = (kind: WingKind, s: WingSection, chordwise: number, height: number) => {
  const z = s.z + chordwise * s.chord;
  const h = height * s.chord;
  // Fins stand up: `span` is height and `y` is the sideways position.
  if (kind === 'fin') return new Vector3(s.y + h, s.span, z);
  return new Vector3(kind === 'right' ? s.span : -s.span, s.y + h, z);
};

/**
 * Lofts part of a wing: from span s0 to s1, and chord fractions c0 to c1
 * (0 = leading edge). Control surfaces are cut from the same wing shape.
 */
export function wingPanel(
  kind: WingKind, sections: WingSection[], s0: number, s1: number, c0: number, c1: number, camber = 0.02,
): BufferGeometry {
  const spans = [s0, ...sections.map((s) => s.span).filter((s) => s > s0 + 1e-3 && s < s1 - 1e-3), s1];
  const steps = 16;
  const chord: number[] = [];
  // Cosine spacing packs points around the leading edge.
  for (let i = 0; i <= steps; i++) chord.push(c0 + (c1 - c0) * (c0 === 0 ? 1 - Math.cos((i / steps) * Math.PI * 0.5) : i / steps));
  const ring: [number, 1 | -1][] = [
    ...[...chord].reverse().map((x): [number, 1 | -1] => [x, 1]),
    ...chord.slice(c0 === 0 ? 1 : 0).map((x): [number, 1 | -1] => [x, -1]),
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  for (const span of spans) {
    const s = sectionAt(sections, span);
    for (const [x, side] of ring) {
      uvs.push(span, x);
      const p = place(kind, s, x, camberLine(x, camber) + side * thickness(x, s.t));
      positions.push(p.x, p.y, p.z);
    }
  }
  const index: number[] = [];
  const count = ring.length;
  const flip = kind !== 'right';
  const tri = (a: number, b: number, c: number) => (flip ? index.push(a, c, b) : index.push(a, b, c));
  for (let i = 0; i < spans.length - 1; i++) {
    for (let j = 0; j < count; j++) {
      const k = (j + 1) % count;
      const a = i * count + j, b = i * count + k, c = a + count, d = b + count;
      tri(a, c, b);
      tri(b, c, d);
    }
  }
  const last = (spans.length - 1) * count;
  for (let j = 1; j < count - 1; j++) {
    tri(0, j, j + 1);
    tri(last, last + j + 1, last + j);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  g.setIndex(index);
  return toCreasedNormals(g, 0.55);
}

export interface Hinged {
  group: Group;
  axis: Vector3;
}

/** A control surface that rotates about its own hinge line. Positive angles move the trailing edge down (right for fins). */
export function controlSurface(
  kind: WingKind, sections: WingSection[], s0: number, s1: number, hinge: number, material: Material, camber = 0.02,
): Hinged {
  const geometry = wingPanel(kind, sections, s0, s1, hinge + 0.006, 1, camber);
  const pivot = place(kind, sectionAt(sections, s0), hinge, camberLine(hinge, camber));
  const outer = place(kind, sectionAt(sections, s1), hinge, camberLine(hinge, camber));
  geometry.translate(-pivot.x, -pivot.y, -pivot.z);
  const group = new Group();
  group.position.copy(pivot);
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  const axis = outer.sub(pivot).normalize();
  if (kind === 'left') axis.negate();
  return { group, axis };
}

export const deflect = ({ group, axis }: Hinged, angle: number) => group.quaternion.setFromAxisAngle(axis, angle);

/** Twisted propeller or fan blade along +y, spinning about z. */
export function bladeGeometry(
  inner: number, outer: number, chord: (f: number) => number, pitch: (f: number) => number, thicknessRatio = 0.1,
): BufferGeometry {
  const rows = 14, ring = 12;
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rows; i++) {
    const f = i / rows;
    const c = chord(f), a = pitch(f);
    for (let j = 0; j < ring; j++) {
      const t = (j / ring) * 2 * Math.PI;
      const u = (Math.cos(t) * c) / 2, v = (Math.sin(t) * c * thicknessRatio) / 2;
      positions.push(u * Math.cos(a) - v * Math.sin(a), inner + (outer - inner) * f, u * Math.sin(a) + v * Math.cos(a));
    }
    if (i < rows) {
      for (let j = 0; j < ring; j++) {
        const k = (j + 1) % ring;
        const p = i * ring + j, q = i * ring + k;
        index.push(p, p + ring, q, q, p + ring, q + ring);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export function solid(geometry: BufferGeometry, material: Material): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Streamlined body along z with a round nose and a pointed tail, centred at its thickest part. */
export function teardrop(length: number, radius: number): BufferGeometry {
  const profile = Array.from({ length: 25 }, (_, i) => {
    const f = i / 24;
    // Thickest at a third of the length.
    const r = f < 0.33 ? Math.sqrt(1 - ((0.33 - f) / 0.33) ** 2) : Math.cos(((f - 0.33) / 0.67) * Math.PI * 0.5) ** 0.85;
    return new Vector2(Math.max(1e-4, r * radius), (f - 0.33) * length);
  });
  return new LatheGeometry(profile, 28).rotateX(Math.PI / 2);
}

export const twoSided = <T extends Material>(m: T): T => {
  m.side = DoubleSide;
  return m;
};
