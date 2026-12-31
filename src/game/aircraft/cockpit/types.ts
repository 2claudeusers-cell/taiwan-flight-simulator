import type { Group } from 'three';
import type { NavInfo } from '../../navigation/navigation';
import type { FlightData, GroundHeight } from '../../physics/FlightModel';
import type { Vec3 } from '../../physics/math';
import type { Surfaces } from '../../physics/aero';

/** Everything an instrument may show. All of it comes from the running simulation. */
export interface CockpitFrame {
  data: FlightData;
  surfaces: Surfaces;
  nav: NavInfo;
  /** Terrain for maps; NaN where nothing has loaded. */
  ground: GroundHeight;
  /** 0 in daylight, 1 at night; drives instrument lighting. */
  night: number;
  dt: number;
}

export interface Cockpit {
  root: Group;
  /** Pilot's eye in body axes: forward, right, down (m). */
  eye: Vec3;
  update(frame: CockpitFrame): void;
}

/** Model axes (x right, y up, z aft) to body axes. */
export const eyeFromModel = (x: number, y: number, z: number): Vec3 => [-z, x, -y];
