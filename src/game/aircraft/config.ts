import type { Vec3 } from '../physics/math';
import { DEG } from '../physics/math';

export type AircraftId = 'swallow' | 'strait200';

export interface ContactPoint {
  /** Position relative to the centre of gravity, body axes (m). */
  pos: Vec3;
  /** Spring (N/m) and damper (N s/m). */
  k: number;
  d: number;
  steer?: boolean;
  brake?: boolean;
}

export interface AeroConfig {
  /** Wing area (m2), span (m), mean chord (m). */
  S: number;
  b: number;
  c: number;
  CL0: number;
  CLa: number;
  CLq: number;
  /** Lift change at full nose-up elevator. */
  CLpitch: number;
  alphaStall: number;
  CD0: number;
  /** Induced drag factor: CDi = K * CL^2. */
  K: number;
  CDbeta: number;
  Cm0: number;
  Cma: number;
  Cmq: number;
  CYb: number;
  Clb: number;
  Clp: number;
  Clr: number;
  Cnb: number;
  Cnp: number;
  Cnr: number;
  /** Moment coefficients at full control deflection (pilot sign: up / right / right). */
  pitchPower: number;
  rollPower: number;
  yawPower: number;
  /** Yaw caused by full right aileron (negative = adverse). */
  adverseYaw: number;
  /** Mach number where wave drag starts. */
  machCrit: number;
}

export interface FlapDetent {
  label: string;
  /** 0 (up) to 1 (full). */
  amount: number;
}

export interface PropEngine {
  kind: 'prop';
  count: 1;
  /** Shaft power (W) and peak propeller efficiency. */
  power: number;
  efficiency: number;
  /** Speed constant for propeller efficiency build-up (m/s). */
  v0: number;
  spoolTime: number;
  idle: number;
  /** Fuel burn at full power (kg/s). */
  fuelFlow: number;
  maxRpm: number;
}

export interface JetEngine {
  kind: 'jet';
  count: 2;
  /** Static thrust per engine (N). */
  thrust: number;
  spoolTime: number;
  idle: number;
  /** Fuel burn at full thrust, all engines (kg/s). */
  fuelFlow: number;
}

export interface AircraftConfig {
  id: AircraftId;
  name: string;
  subtitle: string;
  description: string;
  emptyMass: number;
  fuelCapacity: number;
  startFuel: number;
  /** Principal moments of inertia (kg m2). */
  inertia: Vec3;
  aero: AeroConfig;
  flaps: { detents: FlapDetent[]; dCL: number; dCD: number; dCm: number; travelTime: number; takeoffDetent: number };
  gear: { retractable: boolean; CD: number; travelTime: number; points: ContactPoint[] };
  /** Airframe points that must not hit the ground; `soft` may scrape. */
  airframe: { pos: Vec3; soft?: boolean }[];
  spoilers: { CD: number; dCL: number } | null;
  engine: PropEngine | JetEngine;
  /** Seconds for a control surface to travel from neutral to full. */
  surfaceTime: number;
  assist: { pitchRate: number; rollRate: number; maxPitch: number; minPitch: number; maxBank: number };
  /** Reference speeds in knots IAS, for guidance and warnings. */
  speeds: { rotate: number; climb: number; cruise: number; approach: number; never: number };
  camera: { distance: number; height: number };
}

const swallow: AircraftConfig = {
  id: 'swallow',
  name: 'Swallow 180',
  subtitle: '單引擎螺旋槳飛機',
  description: '四人座高翼輕型機，低速穩定、起降距離短，適合入門及低空觀景。',
  emptyMass: 980,
  fuelCapacity: 145,
  startFuel: 120,
  inertia: [1285, 1825, 2667],
  aero: {
    S: 16.2, b: 11, c: 1.5,
    CL0: 0.31, CLa: 5.14, CLq: 3.9, CLpitch: -0.12, alphaStall: 15 * DEG,
    CD0: 0.031, K: 0.053, CDbeta: 0.17,
    Cm0: 0.02, Cma: -0.89, Cmq: -12.4,
    CYb: -0.31,
    Clb: -0.089, Clp: -0.47, Clr: 0.096,
    Cnb: 0.065, Cnp: -0.03, Cnr: -0.099,
    pitchPower: 0.52, rollPower: 0.055, yawPower: 0.024, adverseYaw: -0.006,
    machCrit: 0.6,
  },
  flaps: {
    detents: [
      { label: '0°', amount: 0 },
      { label: '10°', amount: 0.35 },
      { label: '20°', amount: 0.7 },
      { label: '30°', amount: 1 },
    ],
    dCL: 0.7, dCD: 0.042, dCm: -0.04, travelTime: 6, takeoffDetent: 1,
  },
  gear: {
    retractable: false, CD: 0, travelTime: 1,
    points: [
      { pos: [1.6, 0, 1.31], k: 40000, d: 3200, steer: true },
      { pos: [-0.45, -1.3, 1.31], k: 70000, d: 4600, brake: true },
      { pos: [-0.45, 1.3, 1.31], k: 70000, d: 4600, brake: true },
    ],
  },
  airframe: [
    { pos: [2.6, 0, 0.55] },
    { pos: [5.3 * -1, 0, 0.2], soft: true },
    { pos: [0, -5.5, -0.95] },
    { pos: [0, 5.5, -0.95] },
    { pos: [0, 0, -1.2] },
  ],
  spoilers: null,
  engine: { kind: 'prop', count: 1, power: 134000, efficiency: 0.82, v0: 32, spoolTime: 0.5, idle: 0.05, fuelFlow: 0.0114, maxRpm: 2700 },
  surfaceTime: 0.18,
  assist: { pitchRate: 10 * DEG, rollRate: 40 * DEG, maxPitch: 22 * DEG, minPitch: -25 * DEG, maxBank: 60 * DEG },
  speeds: { rotate: 55, climb: 75, cruise: 115, approach: 65, never: 163 },
  camera: { distance: 13, height: 3 },
};

const strait200: AircraftConfig = {
  id: 'strait200',
  name: 'Strait 200',
  subtitle: '雙引擎民航客機',
  description: '單走道噴射客機，慣性大、反應沉穩，需要提早規劃速度與下降。',
  emptyMass: 57000,
  fuelCapacity: 20000,
  startFuel: 8000,
  inertia: [1.3e6, 3.0e6, 4.1e6],
  aero: {
    S: 122.6, b: 34, c: 4.2,
    CL0: 0.25, CLa: 5.5, CLq: 6, CLpitch: -0.12, alphaStall: 15 * DEG,
    CD0: 0.021, K: 0.043, CDbeta: 0.25,
    Cm0: 0.03, Cma: -1.2, Cmq: -25,
    CYb: -0.8,
    Clb: -0.12, Clp: -0.5, Clr: 0.14,
    Cnb: 0.16, Cnp: -0.02, Cnr: -0.3,
    pitchPower: 0.45, rollPower: 0.038, yawPower: 0.035, adverseYaw: -0.002,
    machCrit: 0.78,
  },
  flaps: {
    detents: [
      { label: 'UP', amount: 0 },
      { label: '1', amount: 0.2 },
      { label: '5', amount: 0.4 },
      { label: '15', amount: 0.6 },
      { label: '30', amount: 1 },
    ],
    dCL: 1.2, dCD: 0.062, dCm: -0.08, travelTime: 16, takeoffDetent: 2,
  },
  gear: {
    retractable: true, CD: 0.018, travelTime: 8,
    points: [
      { pos: [12.5, 0, 4.0], k: 260000, d: 30000, steer: true },
      { pos: [-0.9, -3.6, 4.0], k: 1.2e6, d: 160000, brake: true },
      { pos: [-0.9, 3.6, 4.0], k: 1.2e6, d: 160000, brake: true },
    ],
  },
  airframe: [
    { pos: [16.5, 0, 1.2] },
    { pos: [-13.5, 0, 0.9], soft: true },
    { pos: [3.5, -5.8, 3.2] },
    { pos: [3.5, 5.8, 3.2] },
    { pos: [-6, -17, -0.2] },
    { pos: [-6, 17, -0.2] },
    { pos: [0, 0, 2.0] },
    { pos: [0, 0, -2.0] },
  ],
  spoilers: { CD: 0.045, dCL: -0.3 },
  engine: { kind: 'jet', count: 2, thrust: 118000, spoolTime: 2.2, idle: 0.06, fuelFlow: 2.5 },
  surfaceTime: 0.35,
  assist: { pitchRate: 4 * DEG, rollRate: 15 * DEG, maxPitch: 18 * DEG, minPitch: -15 * DEG, maxBank: 35 * DEG },
  speeds: { rotate: 140, climb: 220, cruise: 290, approach: 145, never: 345 },
  camera: { distance: 52, height: 11 },
};

export const AIRCRAFT: Record<AircraftId, AircraftConfig> = { swallow, strait200 };
