import type { AircraftConfig, JetEngine, PropEngine } from '../aircraft/config';
import type { Air } from './atmosphere';
import type { Vec3 } from './math';
import { DEG, clamp } from './math';

/** Control surface positions, pilot sign: +pitch nose up, +roll right, +yaw nose right. */
export interface Surfaces {
  pitch: number;
  roll: number;
  yaw: number;
  /** 0..1 */
  flaps: number;
  gear: number;
  spoilers: number;
}

export interface AeroResult {
  force: Vec3;
  moment: Vec3;
  alpha: number;
  beta: number;
  airspeed: number;
  qbar: number;
  CL: number;
  CD: number;
  /** 0 attached flow, 1 fully separated. */
  separation: number;
}

export const stallAngle = (cfg: AircraftConfig, flaps: number) => cfg.aero.alphaStall - 2 * DEG * flaps;

/** Fraction of separated flow: 0 well below the stall angle, 1 well above it. */
export function separation(alpha: number, stall: number): number {
  const sharpness = 90;
  return 1 / (1 + Math.exp(-sharpness * (Math.abs(alpha) - stall)));
}

/**
 * Lift coefficient. Linear below the stall, blending into a flat plate beyond it.
 */
export function liftCoefficient(cfg: AircraftConfig, alpha: number, flaps = 0, spoilers = 0): number {
  const a = cfg.aero;
  const sep = separation(alpha, stallAngle(cfg, flaps));
  const linear = a.CL0 + a.CLa * alpha + cfg.flaps.dCL * flaps + (cfg.spoilers?.dCL ?? 0) * spoilers;
  const s = Math.sin(alpha);
  const plate = 2 * Math.sign(alpha) * s * s * Math.cos(alpha);
  return (1 - sep) * linear + sep * plate;
}

/** `groundFactor` scales induced drag: 1 in free air, lower close to the ground. */
export function dragCoefficient(
  cfg: AircraftConfig, alpha: number, beta: number, CL: number, s: Surfaces, mach = 0, groundFactor = 1,
): number {
  const a = cfg.aero;
  const sep = separation(alpha, stallAngle(cfg, s.flaps));
  const over = Math.max(0, mach - a.machCrit);
  const sinA = Math.sin(alpha);
  return (
    a.CD0 +
    a.K * CL * CL * groundFactor +
    cfg.flaps.dCD * s.flaps +
    cfg.gear.CD * s.gear +
    (cfg.spoilers?.CD ?? 0) * s.spoilers +
    a.CDbeta * beta * beta +
    40 * over * over * over +
    sep * 1.8 * sinA * sinA
  );
}

/** Induced drag reduction near the ground (McCormick). */
export function groundEffect(wingHeight: number, span: number): number {
  const r = (16 * Math.max(wingHeight, 0.3)) / span;
  return (r * r) / (1 + r * r);
}

export function aeroForces(
  cfg: AircraftConfig, velAir: Vec3, omega: Vec3, s: Surfaces, air: Air, wingHeight = Infinity,
): AeroResult {
  const [u, v, w] = velAir;
  const airspeed = Math.hypot(u, v, w);
  if (airspeed < 0.5) {
    return { force: [0, 0, 0], moment: [0, 0, 0], alpha: 0, beta: 0, airspeed, qbar: 0, CL: 0, CD: 0, separation: 0 };
  }
  const a = cfg.aero;
  const alpha = Math.atan2(w, u);
  const beta = Math.asin(clamp(v / airspeed, -1, 1));
  const qbar = 0.5 * air.density * airspeed * airspeed;
  const mach = airspeed / air.speedOfSound;
  const ph = (omega[0] * a.b) / (2 * airspeed);
  const qh = (omega[1] * a.c) / (2 * airspeed);
  const rh = (omega[2] * a.b) / (2 * airspeed);
  const sep = separation(alpha, stallAngle(cfg, s.flaps));
  const attached = 1 - 0.75 * sep;

  const CL = liftCoefficient(cfg, alpha, s.flaps, s.spoilers) + a.CLq * qh * (1 - sep) + a.CLpitch * s.pitch;
  const ge = Number.isFinite(wingHeight) ? groundEffect(wingHeight, a.b) : 1;
  const CD = dragCoefficient(cfg, alpha, beta, CL, s, mach, ge);
  const CY = a.CYb * beta;

  // Attached-flow slope for small angles, sine beyond, so extreme attitudes stay bounded.
  const CmAlpha = a.Cma * Math.sin(alpha) * (1 + 0.6 * sep);
  const Cl = a.Clb * beta + a.Clp * ph * attached + a.Clr * rh + a.rollPower * s.roll * attached;
  const Cm = a.Cm0 + CmAlpha + a.Cmq * qh + a.pitchPower * s.pitch * attached + cfg.flaps.dCm * s.flaps;
  const Cn = a.Cnb * beta + a.Cnp * ph + a.Cnr * rh + a.yawPower * s.yaw + a.adverseYaw * s.roll;

  const qS = qbar * a.S;
  const L = qS * CL;
  const D = qS * CD;
  // Drag opposes the airflow; lift is perpendicular to it in the plane of symmetry.
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  return {
    force: [
      (-D * u) / airspeed + L * sa,
      (-D * v) / airspeed + qS * CY,
      (-D * w) / airspeed - L * ca,
    ],
    moment: [qS * a.b * Cl, qS * a.c * Cm, qS * a.b * Cn],
    alpha, beta, airspeed, qbar, CL, CD, separation: sep,
  };
}

function propThrust(e: PropEngine, level: number, v: number, air: Air): number {
  const power = e.power * level * Math.max(0, 1.132 * air.sigma - 0.132);
  const speed = Math.max(v, 0.1);
  return (power * e.efficiency * (1 - Math.exp(-speed / e.v0))) / speed;
}

function jetThrust(e: JetEngine, level: number, v: number, air: Air): number {
  const mach = v / air.speedOfSound;
  return e.count * e.thrust * level * Math.pow(air.sigma, 0.9) * Math.max(0.2, 1 - 0.35 * mach);
}

/** Shaft speed shown to the pilot: RPM for propellers, N1 percent for jets. */
export function engineSpeed(e: PropEngine | JetEngine, level: number): number {
  const [max, idleFraction] = e.kind === 'prop' ? [e.maxRpm, 0.27] : [100, 0.21];
  // Below idle the engine is running down, for example without fuel.
  if (level <= e.idle) return (max * idleFraction * level) / e.idle;
  return max * (idleFraction + ((1 - idleFraction) * (level - e.idle)) / (1 - e.idle));
}

/** Total thrust (N) for an engine level between 0 and 1. */
export const thrust = (e: PropEngine | JetEngine, level: number, airspeed: number, air: Air) =>
  e.kind === 'prop' ? propThrust(e, level, airspeed, air) : jetThrust(e, level, airspeed, air);
