import type { AircraftConfig } from '../aircraft/config';
import type { Euler, Vec3 } from './math';
import { DEG, G0, clamp } from './math';
import { stallAngle } from './aero';

export interface Stick {
  pitch: number;
  roll: number;
  yaw: number;
}

export interface AssistInput {
  stick: Stick;
  euler: Euler;
  omega: Vec3;
  alpha: number;
  beta: number;
  airspeed: number;
  qbar: number;
  flaps: number;
  onGround: boolean;
}

/**
 * Attitude-hold flight assistance, so the aircraft can be flown from a keyboard.
 * The stick moves a target attitude; releasing it holds that attitude. It only
 * moves the control surfaces, so every aerodynamic limit still applies.
 */
export class FlightAssist {
  private pitchTarget = 0;
  private bankTarget = 0;
  private trim = 0;

  constructor(private readonly cfg: AircraftConfig) {}

  reset(euler: Euler) {
    this.pitchTarget = euler.pitch;
    this.bankTarget = euler.roll;
    this.trim = 0;
  }

  update(i: AssistInput, dt: number): Stick {
    const { stick, euler, omega } = i;
    const lim = this.cfg.assist;
    const aero = this.cfg.aero;

    if (i.onGround && stick.pitch <= 0) {
      // Rolling on the wheels: no attitude to hold.
      this.pitchTarget = euler.pitch;
      this.trim = 0;
    } else {
      this.pitchTarget += stick.pitch * lim.pitchRate * dt;
      const maxPitch = i.onGround ? Math.min(lim.maxPitch, 10 * DEG) : lim.maxPitch;
      this.pitchTarget = clamp(this.pitchTarget, euler.pitch - 3 * DEG, euler.pitch + 3 * DEG);
      this.pitchTarget = clamp(this.pitchTarget, lim.minPitch, maxPitch);
    }
    if (i.onGround) {
      this.bankTarget = 0;
    } else {
      this.bankTarget += stick.roll * lim.rollRate * dt;
      this.bankTarget = clamp(this.bankTarget, euler.roll - 12 * DEG, euler.roll + 12 * DEG);
      this.bankTarget = clamp(this.bankTarget, -lim.maxBank, lim.maxBank);
      if (stick.roll === 0 && Math.abs(this.bankTarget) < 3 * DEG) this.bankTarget = 0;
    }

    const v = Math.max(i.airspeed, 15);
    const qbar = Math.max(i.qbar, 60);
    const cosBank = Math.max(Math.cos(euler.roll), 0.4);

    // Pitch: attitude error -> pitch rate -> elevator, with an integrator acting as trim.
    const turnRate = (G0 / v) * Math.sin(euler.roll) * Math.tan(clamp(euler.roll, -1.2, 1.2));
    let qCmd = clamp((2 * (this.pitchTarget - euler.pitch)) / cosBank, -0.25, 0.25) + (i.onGround ? 0 : turnRate);
    // Angle-of-attack protection: push the nose down as the stall approaches.
    const margin = stallAngle(this.cfg, i.flaps) - 3 * DEG - i.alpha;
    if (!i.onGround && margin < 0) qCmd = Math.min(qCmd, 3 * margin);
    const pitchAuth = (qbar * aero.S * aero.c * aero.pitchPower) / this.cfg.inertia[1];
    const qErr = qCmd - omega[1];
    if (!(i.onGround && stick.pitch <= 0)) {
      this.trim = clamp(this.trim + ((6 * qErr) / pitchAuth) * dt, -0.9, 0.9);
    }
    const pitch = clamp((4 * qErr) / pitchAuth + this.trim, -1, 1);

    // Roll: bank error -> roll rate -> aileron.
    const rollAuth = (qbar * aero.S * aero.b * aero.rollPower) / this.cfg.inertia[0];
    const pMax = lim.rollRate * 1.2;
    const pCmd = clamp(2 * (this.bankTarget - euler.roll), -pMax, pMax);
    const rollDamping = (-aero.Clp * aero.b) / (2 * v * aero.rollPower);
    const roll = clamp((3 * (pCmd - omega[0])) / rollAuth + pCmd * rollDamping, -1, 1);

    // Yaw: remove sideslip and damp dutch roll.
    const rTurn = (G0 / v) * Math.sin(euler.roll) * Math.cos(euler.pitch);
    const coordination = i.onGround ? 0 : 1.5 * i.beta - 1.2 * (omega[2] - rTurn);
    const yaw = clamp(stick.yaw + coordination, -1, 1);

    return { pitch, roll, yaw };
  }
}
