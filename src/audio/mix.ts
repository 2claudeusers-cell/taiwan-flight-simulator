import type { AircraftConfig } from '../game/aircraft/config';
import type { FlightData } from '../game/physics/FlightModel';
import { clamp } from '../game/physics/math';

/** Loudness (0..1) and pitch (Hz) of every continuous sound. */
export interface Mix {
  /** Piston engine and propeller: firing frequency, loudness, and how bright it sounds. */
  pistonHz: number;
  piston: number;
  pistonCutoff: number;
  /** Air pushed by the propeller, or the exhaust of the jets. */
  blastHz: number;
  blast: number;
  /** Fan whine of the jets. */
  whineHz: number;
  whine: number;
  windHz: number;
  wind: number;
  /** Tyres on the runway. */
  rollHz: number;
  roll: number;
  /** Everything above passes through the cabin wall. */
  cabinCutoff: number;
}

/** Sounds follow the same flight data as the instruments, never a separate state. */
export function mixFor(d: FlightData, cfg: AircraftConfig, inside: boolean): Mix {
  const speed = d.iasKt / cfg.speeds.never;
  const pressure = clamp(speed * speed, 0, 1.4);
  const dirty = d.flaps * 0.5 + (cfg.gear.retractable ? d.gear * 0.5 : 0) + d.spoilers;
  const rolling = d.onGround ? clamp(d.groundSpeedKt / cfg.speeds.rotate, 0, 1.3) : 0;
  const mix: Mix = {
    pistonHz: 20, piston: 0, pistonCutoff: 400, blastHz: 200, blast: 0, whineHz: 400, whine: 0,
    windHz: 260 + 900 * speed, wind: 0.5 * pressure * (1 + 0.5 * dirty),
    rollHz: 90 + 130 * rolling, roll: 0.42 * Math.sqrt(rolling) * Math.min(1, rolling * 4),
    cabinCutoff: inside ? 1500 : 16000,
  };
  if (cfg.engine.kind === 'prop') {
    // Four cylinders fire twice per turn, the same rate at which two blades pass.
    mix.pistonHz = Math.max(4, d.engineSpeed / 30);
    const turning = clamp(d.engineSpeed / 500, 0, 1);
    mix.piston = turning * (0.2 + 0.4 * d.engine);
    mix.pistonCutoff = 320 + 1500 * d.engine;
    mix.blast = turning * 0.26 * d.engine;
    mix.blastHz = 260 + 420 * d.engine;
  } else {
    const spin = clamp(d.engineSpeed / 100, 0, 1.05);
    mix.blast = d.engine ** 1.3 + 0.12 * clamp(spin * 4, 0, 1);
    mix.blastHz = 110 + 420 * d.engine;
    mix.whineHz = 320 + 2300 * spin;
    mix.whine = clamp(spin * 4, 0, 1) * (0.028 + 0.022 * spin) * (inside ? 0.7 : 1);
  }
  return mix;
}

/** Descent rate (ft/min) that sounds as hard as it gets. */
const HARD = { swallow: 650, strait200: 850 };

/** Notices the moment the wheels meet the ground. */
export class TouchdownListener {
  private airTime = 0;
  private sink = 0;

  reset() {
    this.airTime = this.sink = 0;
  }

  /** Strength 0..1 of a touchdown in this frame, or null. */
  update(d: FlightData, id: keyof typeof HARD, dt: number): number | null {
    if (!d.onGround) {
      this.airTime += dt;
      this.sink = Math.max(0, -d.verticalSpeedFpm);
      return null;
    }
    const landed = this.airTime > 0.25;
    this.airTime = 0;
    return landed ? clamp(this.sink / HARD[id], 0.12, 1) : null;
  }
}

/** Holds the stall warning briefly, so that gusts do not make it stutter. */
export class StallHorn {
  private hold = 0;

  update(d: FlightData, dt: number): boolean {
    this.hold = d.stallWarning ? 0.35 : Math.max(0, this.hold - dt);
    return this.hold > 0;
  }
}
