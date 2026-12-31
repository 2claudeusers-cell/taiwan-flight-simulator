import type { AircraftConfig, ContactPoint } from '../aircraft/config';
import type { ObstacleTest } from '../airport/obstacles';
import { aeroForces, engineSpeed, stallAngle, thrust } from './aero';
import type { AeroResult, Surfaces } from './aero';
import { FlightAssist } from './assist';
import type { Stick } from './assist';
import { RHO0, isa } from './atmosphere';
import type { Quat, Vec3 } from './math';
import {
  DEG, G0, MS_TO_KT, M_TO_FT, approach, clamp, cross, eulerFromQuat, integrateQuat, quatFromEuler, rotate, rotateInverse,
} from './math';

/** Physics always advances in steps of this length, whatever the frame rate. */
export const FIXED_DT = 1 / 120;
const EARTH_RADIUS = 6371000;
const BODY_CONTACT_SPEED = 4;
/** No building is taller than this above the airport (m). */
const OBSTACLE_CEILING = 100;

/** Terrain height above sea level (m) at a position in radians. */
export type GroundHeight = (lat: number, lon: number) => number;

export interface PilotInput extends Stick {
  /** 0..1 */
  throttle: number;
  flapDetent: number;
  gearDown: boolean;
  spoilers: boolean;
  brake: number;
}

export interface Wind {
  /** Direction the wind blows from (rad, true) and speed (m/s). */
  from: number;
  speed: number;
  /** Gust standard deviation (m/s). */
  turbulence: number;
}

export interface Spawn {
  /** Radians, metres above sea level. */
  lat: number;
  lon: number;
  alt: number;
  heading: number;
  /** True airspeed (m/s). */
  speed: number;
  pitch?: number;
}

/** The single source of truth read by HUD, cockpit, audio, camera and models. */
export interface FlightData {
  lat: number;
  lon: number;
  altitudeFt: number;
  aglFt: number;
  iasKt: number;
  tasKt: number;
  groundSpeedKt: number;
  mach: number;
  verticalSpeedFpm: number;
  headingDeg: number;
  /** Rate of heading change, positive to the right (deg/s). */
  turnRateDeg: number;
  pitchDeg: number;
  rollDeg: number;
  alphaDeg: number;
  betaDeg: number;
  loadFactor: number;
  stallWarning: boolean;
  stalled: boolean;
  overspeed: boolean;
  onGround: boolean;
  throttle: number;
  /** Engine output 0..1. */
  engine: number;
  /** Propeller RPM, or N1 in percent for jets. */
  engineSpeed: number;
  fuelKg: number;
  /** Wind at the aircraft, without gusts. */
  windFromDeg: number;
  windKt: number;
  flaps: number;
  flapLabel: string;
  gear: number;
  spoilers: number;
  brake: number;
  crashed: string | null;
}

export class FlightModel {
  lat = 0;
  lon = 0;
  alt = 0;
  /** Body-axis inertial velocity (m/s). */
  vel: Vec3 = [0, 0, 0];
  q: Quat = [1, 0, 0, 0];
  omega: Vec3 = [0, 0, 0];
  engine = 0;
  fuel: number;
  surfaces: Surfaces = { pitch: 0, roll: 0, yaw: 0, flaps: 0, gear: 1, spoilers: 0 };
  input: PilotInput = {
    pitch: 0, roll: 0, yaw: 0, throttle: 0, flapDetent: 0, gearDown: true, spoilers: false, brake: 0,
  };
  wind: Wind = { from: 0, speed: 0, turbulence: 0 };
  /** Tyre grip relative to a dry runway; lower when wet. */
  grip = 1;
  assistEnabled = true;
  onGround = false;
  crashed: string | null = null;
  time = 0;

  private accumulator = 0;
  private gust: Vec3 = [0, 0, 0];
  private seed = 1;
  private readonly assist: FlightAssist;
  private aero: AeroResult;
  private loadFactor = 1;
  private groundAlt = 0;
  private windSpeed = 0;

  constructor(readonly cfg: AircraftConfig, private readonly ground: GroundHeight = () => 0,
    private readonly hitsBuilding: ObstacleTest = () => false) {
    this.assist = new FlightAssist(cfg);
    this.fuel = cfg.startFuel;
    this.aero = aeroForces(cfg, [0, 0, 0], [0, 0, 0], this.surfaces, isa(0));
  }

  get mass() {
    return this.cfg.emptyMass + this.fuel;
  }

  spawn(s: Spawn) {
    this.lat = s.lat;
    this.lon = s.lon;
    this.alt = s.alt;
    this.q = quatFromEuler({ roll: 0, pitch: s.pitch ?? 0, yaw: s.heading });
    // Fly level: velocity is horizontal, so its body components follow the pitch angle.
    // speed is relative to the air, so an airborne start also moves with the wind.
    const ws = s.speed > 0 ? this.wind.speed : 0;
    this.vel = rotateInverse(this.q, [
      s.speed * Math.cos(s.heading) - Math.cos(this.wind.from) * ws,
      s.speed * Math.sin(s.heading) - Math.sin(this.wind.from) * ws,
      0,
    ]);
    this.omega = [0, 0, 0];
    this.crashed = null;
    this.accumulator = 0;
    this.gust = [0, 0, 0];
    this.seed = 1;
    this.surfaces = {
      pitch: 0, roll: 0, yaw: 0,
      flaps: this.cfg.flaps.detents[this.input.flapDetent].amount,
      gear: this.input.gearDown ? 1 : 0,
      spoilers: 0,
    };
    this.engine = this.engineTarget();
    this.groundAlt = this.ground(s.lat, s.lon);
    this.assist.reset(eulerFromQuat(this.q));
  }

  /** Height of the centre of gravity above ground with the aircraft resting on its wheels. */
  static restHeight(cfg: AircraftConfig): number {
    let supported = 0;
    let stiffness = 0;
    for (const p of cfg.gear.points) {
      stiffness += p.k;
      supported += p.k * p.pos[2];
    }
    return supported / stiffness - ((cfg.emptyMass + cfg.startFuel) * G0) / stiffness;
  }

  /** Advances by real elapsed time using fixed steps. Returns the steps taken. */
  update(elapsed: number): number {
    // A long stall (hidden tab, loading) must not trigger a burst of catch-up steps.
    this.accumulator = Math.min(this.accumulator + elapsed, 0.25);
    let steps = 0;
    while (this.accumulator >= FIXED_DT) {
      this.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    return steps;
  }

  /**
   * Pose at the exact display time. Frames rarely line up with physics steps, so the
   * leftover time is extrapolated; without this, fast scenery visibly judders.
   */
  renderPose() {
    const t = this.crashed ? 0 : this.accumulator;
    const ned = this.velocityNed;
    const radius = EARTH_RADIUS + this.alt;
    return {
      lat: this.lat + (ned[0] / radius) * t,
      lon: this.lon + (ned[1] / (radius * Math.cos(this.lat))) * t,
      alt: this.alt - ned[2] * t,
      q: integrateQuat(this.q, this.omega, t),
    };
  }

  private engineTarget() {
    if (this.fuel <= 0) return 0;
    const idle = this.cfg.engine.idle;
    return idle + (1 - idle) * clamp(this.input.throttle, 0, 1);
  }

  private random() {
    // Park-Miller; deterministic so that flights and tests are repeatable.
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  private updateGust(dt: number) {
    const sd = this.wind.turbulence;
    const tau = 2.5;
    const k = Math.sqrt((2 * dt) / tau) * sd * Math.sqrt(3);
    for (let i = 0; i < 3; i++) {
      this.gust[i] += (-this.gust[i] / tau) * dt + k * (2 * this.random() - 1);
    }
  }

  step(dt: number) {
    if (this.crashed) return;
    const { cfg } = this;
    this.time += dt;
    this.updateGust(dt);

    const euler = eulerFromQuat(this.q);
    this.moveSurfaces(euler, dt);
    this.engine += (this.engineTarget() - this.engine) * (1 - Math.exp(-dt / cfg.engine.spoolTime));
    this.fuel = Math.max(0, this.fuel - cfg.engine.fuelFlow * this.engine * dt);

    const air = isa(this.alt);
    // Wind fades close to the ground.
    const agl = this.alt - this.groundAlt;
    const shear = clamp(0.6 + agl / 250, 0.6, 1);
    const ws = this.wind.speed * shear;
    this.windSpeed = ws;
    const windNed: Vec3 = [
      -Math.cos(this.wind.from) * ws + this.gust[0],
      -Math.sin(this.wind.from) * ws + this.gust[1],
      this.gust[2] * shear,
    ];
    const windBody = rotateInverse(this.q, windNed);
    const velAir: Vec3 = [this.vel[0] - windBody[0], this.vel[1] - windBody[1], this.vel[2] - windBody[2]];

    this.aero = aeroForces(cfg, velAir, this.omega, this.surfaces, air, agl);
    const force: Vec3 = [...this.aero.force];
    const moment: Vec3 = [...this.aero.moment];
    force[0] += thrust(cfg.engine, this.engine, this.aero.airspeed, air);

    this.contacts(force, moment);
    if (this.crashed) return;

    const m = this.mass;
    this.loadFactor = -force[2] / (m * G0);
    const grav = rotateInverse(this.q, [0, 0, G0]);
    const coriolis = cross(this.omega, this.vel);
    const [Ix, Iy, Iz] = cfg.inertia;
    const [p, q, r] = this.omega;

    // Semi-implicit Euler: rates first, then attitude and position from the new rates.
    this.omega = [
      p + ((moment[0] - (Iz - Iy) * q * r) / Ix) * dt,
      q + ((moment[1] - (Ix - Iz) * p * r) / Iy) * dt,
      r + ((moment[2] - (Iy - Ix) * p * q) / Iz) * dt,
    ];
    this.vel = [
      this.vel[0] + (force[0] / m + grav[0] - coriolis[0]) * dt,
      this.vel[1] + (force[1] / m + grav[1] - coriolis[1]) * dt,
      this.vel[2] + (force[2] / m + grav[2] - coriolis[2]) * dt,
    ];
    this.q = integrateQuat(this.q, this.omega, dt);
    const ned = rotate(this.q, this.vel);
    const radius = EARTH_RADIUS + this.alt;
    this.lat += (ned[0] / radius) * dt;
    this.lon += (ned[1] / (radius * Math.cos(this.lat))) * dt;
    this.alt -= ned[2] * dt;
  }

  private moveSurfaces(euler: ReturnType<typeof eulerFromQuat>, dt: number) {
    const { cfg, input, surfaces: s } = this;
    const cmd = this.assistEnabled
      ? this.assist.update(
          {
            stick: input, euler, omega: this.omega, alpha: this.aero.alpha, beta: this.aero.beta,
            airspeed: this.aero.airspeed, qbar: this.aero.qbar, flaps: s.flaps, onGround: this.onGround,
          },
          dt,
        )
      : input;
    if (!this.assistEnabled) this.assist.reset(euler);
    const rate = dt / cfg.surfaceTime;
    s.pitch = approach(s.pitch, clamp(cmd.pitch, -1, 1), rate);
    s.roll = approach(s.roll, clamp(cmd.roll, -1, 1), rate);
    s.yaw = approach(s.yaw, clamp(cmd.yaw, -1, 1), rate);
    s.flaps = approach(s.flaps, cfg.flaps.detents[input.flapDetent].amount, dt / cfg.flaps.travelTime);
    const gearDown = !cfg.gear.retractable || input.gearDown;
    s.gear = approach(s.gear, gearDown ? 1 : 0, dt / cfg.gear.travelTime);
    // Ground spoilers extend with the brakes, as on a real airliner after touchdown.
    const spoil = cfg.spoilers && (input.spoilers || (this.onGround && input.brake > 0.5 && this.vel[0] > 15));
    s.spoilers = approach(s.spoilers, spoil ? 1 : 0, dt / 0.8);
  }

  private contacts(force: Vec3, moment: Vec3) {
    const { cfg } = this;
    this.groundAlt = this.ground(this.lat, this.lon);
    this.onGround = false;
    if (this.alt - this.groundAlt < OBSTACLE_CEILING && this.cfg.airframe.some(({ pos }) => this.touchesBuilding(pos))) {
      this.crashed = '撞上建築物';
      return;
    }
    // Skip per-wheel work when clearly airborne.
    if (this.alt - this.groundAlt > cfg.aero.b + 20) return;

    const wheelsUsable = this.surfaces.gear > 0.95;
    if (wheelsUsable) {
      for (const p of cfg.gear.points) this.wheel(p, force, moment);
      if (this.crashed) return;
    }
    for (const point of cfg.airframe) {
      const { depth, velNed, normal } = this.probe(point.pos);
      if (depth <= 0) continue;
      const speed = Math.hypot(velNed[0], velNed[1]);
      if (!point.soft || velNed[2] > BODY_CONTACT_SPEED) {
        this.crashed = speed > 15 || velNed[2] > BODY_CONTACT_SPEED ? '機體高速撞擊地面' : '機身觸地損毀';
        return;
      }
      // Tail scrape.
      const n = Math.max(0, cfg.gear.points[1].k * depth + cfg.gear.points[1].d * velNed[2]);
      this.applyGroundForce(point.pos, normal, n, [0, 0, 0], force, moment);
    }
  }

  private touchesBuilding(pos: Vec3) {
    const [n, e, d] = rotate(this.q, pos);
    return this.hitsBuilding(this.lat + n / EARTH_RADIUS, this.lon + e / (EARTH_RADIUS * Math.cos(this.lat)), this.alt - d);
  }

  /** Ground clearance and velocity of a body-fixed point. */
  private probe(pos: Vec3) {
    const offset = rotate(this.q, pos);
    const lat = this.lat + offset[0] / EARTH_RADIUS;
    const lon = this.lon + offset[1] / (EARTH_RADIUS * Math.cos(this.lat));
    const depth = this.ground(lat, lon) - (this.alt - offset[2]);
    const spin = cross(this.omega, pos);
    const velNed = rotate(this.q, [this.vel[0] + spin[0], this.vel[1] + spin[1], this.vel[2] + spin[2]]);
    return { depth, velNed, normal: rotateInverse(this.q, [0, 0, -1]) };
  }

  private applyGroundForce(pos: Vec3, up: Vec3, n: number, tangentNed: Vec3, force: Vec3, moment: Vec3) {
    const t = rotateInverse(this.q, tangentNed);
    const f: Vec3 = [up[0] * n + t[0], up[1] * n + t[1], up[2] * n + t[2]];
    const m = cross(pos, f);
    for (let i = 0; i < 3; i++) {
      force[i] += f[i];
      moment[i] += m[i];
    }
  }

  private wheel(p: ContactPoint, force: Vec3, moment: Vec3) {
    const { depth, velNed, normal } = this.probe(p.pos);
    if (depth <= 0) return;
    if (velNed[2] > 6) {
      this.crashed = '下沉率過大，起落架損毀';
      return;
    }
    this.onGround = true;
    const n = Math.max(0, p.k * depth + p.d * velNed[2]);
    const { yaw } = eulerFromQuat(this.q);
    const speed = Math.hypot(velNed[0], velNed[1]);
    // Full tiller at walking pace, only a few degrees at take-off speed.
    const steer = p.steer ? this.input.yaw * (45 * DEG) / (1 + (speed / 7) ** 1.6) : 0;
    const dir = yaw + steer;
    const cx = Math.cos(dir), cy = Math.sin(dir);
    const vLong = velNed[0] * cx + velNed[1] * cy;
    const vLat = -velNed[0] * cy + velNed[1] * cx;
    const muLong = 0.018 + (p.brake ? 0.42 * this.grip * this.input.brake : 0);
    // Friction saturates; the linear range near zero speed avoids chatter.
    let fLong = -muLong * n * clamp(vLong / 0.3, -1, 1);
    let fLat = -0.75 * this.grip * n * clamp(vLat / Math.max(0.4, 0.08 * Math.abs(vLong)), -1, 1);
    const total = Math.hypot(fLong, fLat);
    const max = 0.8 * this.grip * n;
    if (total > max) {
      fLong *= max / total;
      fLat *= max / total;
    }
    this.applyGroundForce(p.pos, normal, n, [fLong * cx - fLat * cy, fLong * cy + fLat * cx, 0], force, moment);
  }

  get euler() {
    return eulerFromQuat(this.q);
  }

  /** Velocity in north/east/down axes (m/s). */
  get velocityNed() {
    return rotate(this.q, this.vel);
  }

  data(): FlightData {
    const e = this.euler;
    const ned = this.velocityNed;
    const air = isa(this.alt);
    const { airspeed, alpha, beta } = this.aero;
    const iasKt = airspeed * Math.sqrt(air.density / RHO0) * MS_TO_KT;
    const stall = stallAngle(this.cfg, this.surfaces.flaps);
    const airborne = !this.onGround;
    return {
      lat: this.lat,
      lon: this.lon,
      altitudeFt: this.alt * M_TO_FT,
      aglFt: Math.max(0, this.alt - this.groundAlt - FlightModel.restHeight(this.cfg)) * M_TO_FT,
      iasKt,
      tasKt: airspeed * MS_TO_KT,
      groundSpeedKt: Math.hypot(ned[0], ned[1]) * MS_TO_KT,
      mach: airspeed / air.speedOfSound,
      verticalSpeedFpm: -ned[2] * M_TO_FT * 60,
      headingDeg: ((e.yaw / DEG) % 360 + 360) % 360,
      turnRateDeg: (this.omega[1] * Math.sin(e.roll) + this.omega[2] * Math.cos(e.roll)) / Math.max(0.1, Math.cos(e.pitch)) / DEG,
      pitchDeg: e.pitch / DEG,
      rollDeg: e.roll / DEG,
      alphaDeg: alpha / DEG,
      betaDeg: beta / DEG,
      loadFactor: this.loadFactor,
      stallWarning: airborne && alpha > stall - 3 * DEG,
      stalled: airborne && alpha > stall,
      overspeed: iasKt > this.cfg.speeds.never,
      onGround: this.onGround,
      throttle: this.input.throttle,
      engine: this.engine,
      engineSpeed: engineSpeed(this.cfg.engine, this.engine),
      fuelKg: this.fuel,
      windFromDeg: ((this.wind.from / DEG) % 360 + 360) % 360,
      windKt: this.windSpeed * MS_TO_KT,
      flaps: this.surfaces.flaps,
      flapLabel: this.cfg.flaps.detents[this.input.flapDetent].label,
      gear: this.surfaces.gear,
      spoilers: this.surfaces.spoilers,
      brake: this.input.brake,
      crashed: this.crashed,
    };
  }
}
