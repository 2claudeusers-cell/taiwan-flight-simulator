import TAIPEI from './taipei.json';

/**
 * Simplified shapes made for this game, not surveyed models. Positions, outlines and the main
 * heights of Taipei 101 come from OpenStreetMap; the proportions and both dome heights are estimates.
 */
export type Finish = 'jade' | 'metal' | 'dome' | 'stone';

/** A slice of a landmark between two outlines with the same number of corners. */
export interface Tier {
  lower: number[];
  upper: number[];
  z0: number;
  z1: number;
  finish: Finish;
  /** The larger outline, used for collisions. */
  wide: number[];
}

const centre = (p: number[]): [number, number] => {
  let x = 0, y = 0;
  for (let i = 0; i < p.length; i += 2) {
    x += (p[i] * 2) / p.length;
    y += (p[i + 1] * 2) / p.length;
  }
  return [x, y];
};

/** Direction and size of the smallest rectangle around an outline. */
function box(p: number[]) {
  const [cx, cy] = centre(p);
  let best = { angle: 0, size: Infinity, x: cx, y: cy };
  for (let a = 0; a < 90; a++) {
    const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180);
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 2) {
      const u = p[i] * c + p[i + 1] * s, v = p[i + 1] * c - p[i] * s;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const size = Math.max(u1 - u0, v1 - v0), u = (u0 + u1) / 2, v = (v0 + v1) / 2;
    if (size < best.size) best = { angle: (a * Math.PI) / 180, size, x: u * c - v * s, y: u * s + v * c };
  }
  return best;
}

const tiers: Tier[] = [];
const add = (lower: number[], upper: number[], z0: number, z1: number, finish: Finish, wide = lower) =>
  tiers.push({ lower, upper, z0, z1, finish, wide });

/** Square with stepped corners, `size` metres across. */
function notched(at: { x: number; y: number; angle: number }, size: number, notch = 0.1): number[] {
  const h = size / 2, k = h * (1 - 2 * notch);
  const c = Math.cos(at.angle), s = Math.sin(at.angle);
  return [[h, -k], [h, k], [k, k], [k, h], [-k, h], [-k, k], [-h, k], [-h, -k], [-k, -k], [-k, -h], [k, -h], [k, -k]]
    .flatMap(([x, y]) => [at.x + x * c - y * s, at.y + x * s + y * c]);
}

// Taipei 101: a tapering base, eight flared modules of eight floors, a slim top and the spire.
{
  const at = box(TAIPEI.landmarks.tower);
  const w = Math.min(64, at.size);
  const ring = (k: number) => notched(at, w * k);
  const BASE = 114, SHOULDER = 390.6, MODULE = (SHOULDER - BASE) / 8;
  add(ring(1), ring(0.76), 0, BASE, 'jade');
  for (let i = 0; i < 8; i++) {
    const z = BASE + i * MODULE;
    add(ring(0.72), ring(0.86), z, z + MODULE - 1.5, 'jade', ring(0.86));
    add(ring(0.89), ring(0.89), z + MODULE - 1.5, z + MODULE, 'metal');
  }
  add(ring(0.44), ring(0.4), SHOULDER, 427, 'jade');
  add(ring(0.46), ring(0.46), 427, 430, 'metal');
  add(ring(0.28), ring(0.24), 430, 448, 'metal');
  add(ring(0.1), ring(0.07), 448, 490, 'metal');
  add(ring(0.05), ring(0.01), 490, 508, 'metal');
}

/** Low walls under a rounded roof that follows the outline. */
function dome(p: number[], wall: number, top: number) {
  const [cx, cy] = centre(p);
  const ring = (k: number) => p.map((v, i) => (i % 2 ? cy : cx) + (v - (i % 2 ? cy : cx)) * k);
  add(p, p, 0, wall, 'stone');
  const N = 7;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * (Math.PI / 2), b = ((i + 1) / N) * (Math.PI / 2);
    add(ring(Math.cos(a)), ring(Math.max(0.02, Math.cos(b))), wall + (top - wall) * Math.sin(a), wall + (top - wall) * Math.sin(b), 'dome');
  }
}
dome(TAIPEI.landmarks.dome, 22, 58);
dome(TAIPEI.landmarks.arena, 16, 36);

export const TIERS: readonly Tier[] = tiers;
