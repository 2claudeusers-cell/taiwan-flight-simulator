/**
 * Axes used by the flight model:
 *   body  x forward, y right, z down
 *   NED   x north,   y east,  z down
 * Quaternions are [w, x, y, z] and rotate body vectors into NED.
 */
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export const DEG = Math.PI / 180;
export const G0 = 9.80665;
export const MS_TO_KT = 1.943844;
export const M_TO_FT = 3.28084;

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Moves `v` toward `target` by at most `maxStep`. */
export const approach = (v: number, target: number, maxStep: number) =>
  v + clamp(target - v, -maxStep, maxStep);
/** Wraps an angle to (-PI, PI]. */
export const wrapPi = (a: number) => {
  const w = (a + Math.PI) % (2 * Math.PI);
  return (w < 0 ? w + 2 * Math.PI : w) - Math.PI;
};

export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export function rotate(q: Quat, v: Vec3): Vec3 {
  const [w, x, y, z] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + y * tz - z * ty,
    v[1] + w * ty + z * tx - x * tz,
    v[2] + w * tz + x * ty - y * tx,
  ];
}

export const rotateInverse = (q: Quat, v: Vec3): Vec3 => rotate([q[0], -q[1], -q[2], -q[3]], v);

export function integrateQuat(q: Quat, omega: Vec3, dt: number): Quat {
  const [w, x, y, z] = q;
  const [p, r1, r2] = omega;
  const h = 0.5 * dt;
  const n: Quat = [
    w + h * (-x * p - y * r1 - z * r2),
    x + h * (w * p + y * r2 - z * r1),
    y + h * (w * r1 - x * r2 + z * p),
    z + h * (w * r2 + x * r1 - y * p),
  ];
  const len = Math.hypot(n[0], n[1], n[2], n[3]);
  return [n[0] / len, n[1] / len, n[2] / len, n[3] / len];
}

export interface Euler {
  roll: number;
  pitch: number;
  yaw: number;
}

export function quatFromEuler({ roll, pitch, yaw }: Euler): Quat {
  const cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  const cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  return [
    cr * cp * cy + sr * sp * sy,
    sr * cp * cy - cr * sp * sy,
    cr * sp * cy + sr * cp * sy,
    cr * cp * sy - sr * sp * cy,
  ];
}

export function eulerFromQuat([w, x, y, z]: Quat): Euler {
  return {
    roll: Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)),
    pitch: Math.asin(clamp(2 * (w * y - z * x), -1, 1)),
    yaw: Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)),
  };
}
