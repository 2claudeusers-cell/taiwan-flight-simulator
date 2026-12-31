import type { AircraftConfig } from '../aircraft/config';
import { DEG, clamp, rotate, wrapPi } from '../physics/math';
import type { Quat, Vec3 } from '../physics/math';

export type CameraMode = 'chase' | 'cockpit' | 'orbit' | 'flyby';
export const CAMERA_LABEL: Record<CameraMode, string> = {
  chase: '追尾視角', cockpit: '駕駛艙', orbit: '環繞視角', flyby: '定點飛越',
};
const ORDER: CameraMode[] = ['chase', 'cockpit', 'orbit', 'flyby'];
const OUTSIDE_FOV = 50 * DEG;
const COCKPIT_FOV = 62 * DEG;
/** Resting head position looks slightly down, to see both the panel and the horizon. */
const COCKPIT_PITCH = -13 * DEG;

export interface CameraPose {
  /** Metres from the aircraft: east, north, up. */
  offset: Vec3;
  direction: Vec3;
  up: Vec3;
  /** Vertical field of view (rad). */
  fov: number;
}

export interface CameraSubject {
  yaw: number;
  pitch: number;
  /** Body to north/east/down. */
  attitude: Quat;
  /** Velocity north, east, down (m/s). */
  velocity: Vec3;
  /** Ground height under a point offset east/north from the aircraft, relative to the aircraft (m). */
  groundBelow: (east: number, north: number) => number;
}

const nedToEnu = ([n, e, d]: Vec3): Vec3 => [e, n, -d];

/** All cameras. Works in a local east/north/up frame centred on the aircraft. */
export class CameraRig {
  mode: CameraMode = 'chase';
  private orbitYaw = 0;
  private orbitPitch = 0;
  private zoom = 1;
  private yaw = 0;
  private pitch = 0;
  private lookYaw = 0;
  private lookPitch = COCKPIT_PITCH;
  private cockpitFov = COCKPIT_FOV;
  private flyby: Vec3 = [0, 0, 0];
  private dragging = false;
  private idle = 0;

  /** `eye` is the pilot's eye in body axes: forward, right, down (m). */
  constructor(private readonly cfg: AircraftConfig['camera'], private readonly eye: Vec3 = [0, 0, 0]) {}

  /** Realigns with the aircraft after a restart. The chosen view is kept. */
  reset(yaw: number) {
    this.yaw = yaw;
    this.pitch = 0;
    this.orbitYaw = this.orbitPitch = 0;
    this.zoom = 1;
    this.centreView();
    if (this.mode === 'flyby') this.mode = 'chase';
  }

  private centreView() {
    this.lookYaw = 0;
    this.lookPitch = COCKPIT_PITCH;
    this.cockpitFov = COCKPIT_FOV;
  }

  next(subject: CameraSubject) {
    this.mode = ORDER[(ORDER.indexOf(this.mode) + 1) % ORDER.length];
    this.orbitYaw = this.mode === 'orbit' ? 140 * DEG : 0;
    this.orbitPitch = 0;
    if (this.mode === 'cockpit') this.centreView();
    if (this.mode === 'flyby') this.placeFlyby(subject);
  }

  setDragging(on: boolean) {
    this.dragging = on;
  }

  drag(dx: number, dy: number) {
    this.idle = 0;
    if (this.mode === 'cockpit') {
      // The scene follows the pointer, so sensitivity shrinks as the view zooms in.
      const rate = 0.0035 * (this.cockpitFov / COCKPIT_FOV);
      this.lookYaw = clamp(this.lookYaw - dx * rate, -150 * DEG, 150 * DEG);
      this.lookPitch = clamp(this.lookPitch + dy * rate, -70 * DEG, 65 * DEG);
      return;
    }
    this.orbitYaw = wrapPi(this.orbitYaw + dx * 0.005);
    this.orbitPitch = clamp(this.orbitPitch + dy * 0.004, -30 * DEG, 75 * DEG);
  }

  wheel(delta: number) {
    if (this.mode === 'cockpit') this.cockpitFov = clamp(this.cockpitFov * Math.exp(delta * 0.0008), 22 * DEG, 85 * DEG);
    else this.zoom = clamp(this.zoom * Math.exp(delta * 0.001), 0.45, 6);
  }

  private placeFlyby({ velocity }: CameraSubject) {
    const speed = Math.max(Math.hypot(velocity[0], velocity[1]), 5);
    const n = velocity[0] / speed, e = velocity[1] / speed;
    const ahead = speed * 4 + this.cfg.distance;
    const side = this.cfg.distance * 1.6;
    this.flyby = [e * ahead + n * side, n * ahead - e * side, -velocity[2] * 4 + this.cfg.height * 0.3];
  }

  private cockpitPose({ attitude }: CameraSubject): CameraPose {
    const cy = Math.cos(this.lookYaw), sy = Math.sin(this.lookYaw);
    const cp = Math.cos(this.lookPitch), sp = Math.sin(this.lookPitch);
    const toEnu = (v: Vec3) => nedToEnu(rotate(attitude, v));
    return {
      offset: toEnu(this.eye),
      direction: toEnu([cp * cy, cp * sy, -sp]),
      up: toEnu([-sp * cy, -sp * sy, -cp]),
      fov: this.cockpitFov,
    };
  }

  update(subject: CameraSubject, dt: number): CameraPose {
    const follow = 1 - Math.exp(-dt * 3.2);
    this.yaw = wrapPi(this.yaw + wrapPi(subject.yaw - this.yaw) * follow);
    this.pitch += (subject.pitch * 0.55 - this.pitch) * follow;
    if (this.mode === 'cockpit') return this.cockpitPose(subject);
    // After a look around, the chase camera drifts back behind the aircraft.
    this.idle += dt;
    if (this.mode === 'chase' && !this.dragging && this.idle > 2.5) {
      const back = Math.exp(-dt * 1.8);
      this.orbitYaw *= back;
      this.orbitPitch *= back;
    }

    let offset: Vec3;
    if (this.mode === 'flyby') {
      this.flyby[0] -= subject.velocity[1] * dt;
      this.flyby[1] -= subject.velocity[0] * dt;
      this.flyby[2] += subject.velocity[2] * dt;
      const speed = Math.hypot(...subject.velocity);
      if (Math.hypot(...this.flyby) > Math.max(speed * 7, this.cfg.distance * 6)) this.placeFlyby(subject);
      offset = [...this.flyby];
    } else {
      const base = this.mode === 'chase' ? this.yaw : 0;
      const yaw = base + this.orbitYaw;
      const elevation = clamp(Math.atan2(this.cfg.height, this.cfg.distance) + this.orbitPitch - this.pitch, -40 * DEG, 85 * DEG);
      const d = this.cfg.distance * this.zoom;
      offset = [
        -Math.sin(yaw) * Math.cos(elevation) * d,
        -Math.cos(yaw) * Math.cos(elevation) * d,
        Math.sin(elevation) * d,
      ];
    }
    // Never go below the ground.
    offset[2] = Math.max(offset[2], subject.groundBelow(offset[0], offset[1]) + 1.2);

    const lift = this.mode === 'flyby' ? 0 : this.cfg.height * 0.25;
    const look: Vec3 = [-offset[0], -offset[1], lift - offset[2]];
    const len = Math.hypot(...look);
    const direction: Vec3 = [look[0] / len, look[1] / len, look[2] / len];
    const flat = Math.max(Math.hypot(direction[0], direction[1]), 1e-4);
    const up: Vec3 = [(-direction[0] * direction[2]) / flat, (-direction[1] * direction[2]) / flat, flat];
    return { offset, direction, up, fov: OUTSIDE_FOV };
  }
}
