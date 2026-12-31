import type { Group, Sprite } from 'three';
import type { FlightData } from '../../physics/FlightModel';
import type { Surfaces } from '../../physics/aero';

export interface AircraftModel {
  root: Group;
  /** Applies flight state to moving parts. */
  animate(data: FlightData, surfaces: Surfaces, dt: number, time: number): void;
}

export interface Lamps {
  steady: Sprite[];
  strobes: Sprite[];
  beacons: Sprite[];
}

export function animateLamps({ strobes, beacons }: Lamps, time: number) {
  const strobe = time % 1.2;
  const on = strobe < 0.05 || (strobe > 0.12 && strobe < 0.17);
  for (const s of strobes) s.visible = on;
  const pulse = Math.max(0, Math.sin(time * 5.2)) ** 6;
  for (const b of beacons) b.material.opacity = pulse;
}
