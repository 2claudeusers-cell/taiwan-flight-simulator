import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../game/aircraft/config';
import type { AircraftId } from '../game/aircraft/config';
import { aeroForces, dragCoefficient, groundEffect, liftCoefficient, stallAngle, thrust } from '../game/physics/aero';
import type { Surfaces } from '../game/physics/aero';
import { isa } from '../game/physics/atmosphere';
import { FIXED_DT, FlightModel } from '../game/physics/FlightModel';
import { DEG, G0, MS_TO_KT, eulerFromQuat, quatFromEuler, rotate, rotateInverse } from '../game/physics/math';
import type { Vec3 } from '../game/physics/math';

const clean: Surfaces = { pitch: 0, roll: 0, yaw: 0, flaps: 0, gear: 0, spoilers: 0 };
const ids: AircraftId[] = ['swallow', 'strait200'];
const LAT = 25.07 * DEG;
const LON = 121.55 * DEG;

/** Airborne at cruise speed, trimmed by the assist. */
function airborne(id: AircraftId, alt = 1500, ktTas?: number) {
  const cfg = AIRCRAFT[id];
  const m = new FlightModel(cfg);
  m.input = { ...m.input, throttle: 0.7, gearDown: false };
  m.spawn({ lat: LAT, lon: LON, alt, heading: 0, speed: (ktTas ?? cfg.speeds.cruise * 0.9) / MS_TO_KT });
  return m;
}

function run(m: FlightModel, seconds: number, each?: (m: FlightModel, t: number) => void) {
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) {
    each?.(m, i * FIXED_DT);
    m.step(FIXED_DT);
  }
}

/** Test pilot: flies the stick to reach a pitch and bank angle. */
function fly(m: FlightModel, pitchDeg: number, bankDeg: number) {
  const d = m.data();
  const s = (e: number, w: number) => (Math.abs(e) < 0.4 ? 0 : Math.max(-1, Math.min(1, e / w)));
  m.input.pitch = s(pitchDeg - d.pitchDeg, 4);
  m.input.roll = s(bankDeg - d.rollDeg, 8);
}

describe('math', () => {
  it('round-trips Euler angles and vectors', () => {
    const e = { roll: 0.4, pitch: -0.3, yaw: 2.1 };
    const q = quatFromEuler(e);
    const back = eulerFromQuat(q);
    expect(back.roll).toBeCloseTo(e.roll, 10);
    expect(back.pitch).toBeCloseTo(e.pitch, 10);
    expect(back.yaw).toBeCloseTo(e.yaw, 10);
    const v: Vec3 = [1, 2, 3];
    rotateInverse(q, rotate(q, v)).forEach((c, i) => expect(c).toBeCloseTo(v[i], 10));
  });
  it('points the nose up for positive pitch and east for yaw 90', () => {
    expect(rotate(quatFromEuler({ roll: 0, pitch: 0.2, yaw: 0 }), [1, 0, 0])[2]).toBeLessThan(0);
    expect(rotate(quatFromEuler({ roll: 0, pitch: 0, yaw: 90 * DEG }), [1, 0, 0])[1]).toBeCloseTo(1, 10);
  });
});

describe('atmosphere', () => {
  it('matches ISA tables', () => {
    expect(isa(0).density).toBeCloseTo(1.225, 3);
    expect(isa(5000).density).toBeCloseTo(0.7364, 3);
    expect(isa(11000).pressure).toBeCloseTo(22632, -1);
    expect(isa(0).speedOfSound).toBeCloseTo(340.3, 1);
  });
});

describe.each(ids)('aerodynamics: %s', (id) => {
  const cfg = AIRCRAFT[id];
  const air = isa(0);

  it('lift rises with angle of attack, then drops past the stall', () => {
    const cl = (deg: number) => liftCoefficient(cfg, deg * DEG);
    expect(cl(8)).toBeGreaterThan(cl(2));
    const stall = stallAngle(cfg, 0) / DEG;
    expect(cl(stall + 8)).toBeLessThan(cl(stall - 2) * 0.75);
  });
  it('flaps add lift and drag', () => {
    expect(liftCoefficient(cfg, 0.05, 1)).toBeGreaterThan(liftCoefficient(cfg, 0.05, 0) + 0.5);
    expect(dragCoefficient(cfg, 0.05, 0, 0.5, { ...clean, flaps: 1 })).toBeGreaterThan(
      dragCoefficient(cfg, 0.05, 0, 0.5, clean),
    );
  });
  it('extended gear never reduces drag', () => {
    expect(dragCoefficient(cfg, 0, 0, 0.3, { ...clean, gear: 1 })).toBeGreaterThanOrEqual(
      dragCoefficient(cfg, 0, 0, 0.3, clean),
    );
  });
  it('has a stall speed typical of its class', () => {
    let clMax = 0;
    for (let a = 0; a < 25; a += 0.25) clMax = Math.max(clMax, liftCoefficient(cfg, a * DEG, 1));
    const w = (cfg.emptyMass + cfg.startFuel) * G0;
    const vs = Math.sqrt((2 * w) / (air.density * cfg.aero.S * clMax)) * MS_TO_KT;
    const [lo, hi] = id === 'swallow' ? [38, 52] : [95, 118];
    expect(vs).toBeGreaterThan(lo);
    expect(vs).toBeLessThan(hi);
    expect(cfg.speeds.approach).toBeGreaterThan(vs * 1.2);
  });
  it('moments follow the pilot sign convention and damp rotation', () => {
    const v: Vec3 = [70, 0, 1];
    const m = (s: Partial<Surfaces>, w: Vec3 = [0, 0, 0]) => aeroForces(cfg, v, w, { ...clean, ...s }, air).moment;
    const base = m({});
    expect(m({ pitch: 1 })[1]).toBeGreaterThan(base[1]);
    expect(m({ roll: 1 })[0]).toBeGreaterThan(0);
    expect(m({ yaw: 1 })[2]).toBeGreaterThan(0);
    expect(m({}, [0.2, 0, 0])[0]).toBeLessThan(0);
    expect(m({}, [0, 0.2, 0])[1]).toBeLessThan(base[1]);
    expect(m({}, [0, 0, 0.2])[2]).toBeLessThan(0);
  });
  it('is statically stable in pitch and yaw', () => {
    const at = (vel: Vec3) => aeroForces(cfg, vel, [0, 0, 0], clean, air).moment;
    expect(at([70, 0, 7])[1]).toBeLessThan(at([70, 0, 0])[1]);
    expect(at([70, 5, 0])[2]).toBeGreaterThan(0);
  });
  it('thrust falls with altitude and speed', () => {
    const t = (v: number, h: number) => thrust(cfg.engine, 1, v, isa(h));
    expect(t(60, 0)).toBeGreaterThan(t(60, 3000));
    expect(t(10, 0)).toBeGreaterThan(t(80, 0));
    expect(t(0, 0)).toBeGreaterThan(0);
  });
  it('ground effect cuts induced drag near the runway only', () => {
    expect(groundEffect(1, cfg.aero.b)).toBeLessThan(0.7);
    expect(groundEffect(cfg.aero.b * 2, cfg.aero.b)).toBeGreaterThan(0.99);
  });
});

describe.each(ids)('flight: %s', (id) => {
  const cfg = AIRCRAFT[id];

  it('rests on its wheels without moving or crashing', () => {
    const m = new FlightModel(cfg);
    m.input.brake = 1;
    m.spawn({ lat: LAT, lon: LON, alt: FlightModel.restHeight(cfg), heading: 1, speed: 0 });
    run(m, 10);
    const d = m.data();
    expect(d.crashed).toBeNull();
    expect(d.onGround).toBe(true);
    expect(d.groundSpeedKt).toBeLessThan(0.5);
    expect(Math.abs(d.pitchDeg)).toBeLessThan(2);
    expect(Math.abs(d.rollDeg)).toBeLessThan(0.5);
  });

  it('takes off, climbs, turns onto a new heading and descends', () => {
    const m = new FlightModel(cfg);
    m.input = { ...m.input, throttle: 1, flapDetent: cfg.flaps.takeoffDetent };
    m.spawn({ lat: LAT, lon: LON, alt: FlightModel.restHeight(cfg), heading: 90 * DEG, speed: 0 });
    let liftoff: { t: number; dist: number } | null = null;
    run(m, 90, (f, t) => {
      const d = f.data();
      f.input.pitch = 0;
      if (d.iasKt > cfg.speeds.rotate) fly(f, id === 'swallow' ? 7 : 10, 0);
      if (!liftoff && t > 2 && !d.onGround) {
        liftoff = { t, dist: (f.lon - LON) * Math.cos(LAT) * 6371000 };
      }
      if (d.aglFt > 200) f.input.gearDown = false;
    });
    expect(m.crashed).toBeNull();
    expect(liftoff).not.toBeNull();
    // Both must leave the ground within Songshan's 2,605 m runway.
    expect(liftoff!.dist).toBeLessThan(id === 'swallow' ? 600 : 2300);
    let d = m.data();
    expect(d.aglFt).toBeGreaterThan(400);
    expect(d.verticalSpeedFpm).toBeGreaterThan(300);
    expect(Math.abs(d.headingDeg - 90)).toBeLessThan(5);

    // Right turn, flaps up.
    m.input.throttle = 0.85;
    m.input.flapDetent = 0;
    const h0 = d.headingDeg;
    run(m, 25, (f) => fly(f, 4, 25));
    d = m.data();
    expect(d.rollDeg).toBeGreaterThan(20);
    expect(d.headingDeg - h0).toBeGreaterThan(25);
    expect(Math.abs(d.betaDeg)).toBeLessThan(3);
    run(m, 8, (f) => fly(f, 3, 0));
    expect(Math.abs(m.data().rollDeg)).toBeLessThan(3);

    // Descent.
    m.input.throttle = 0.15;
    const before = m.data().altitudeFt;
    run(m, 15, (f) => fly(f, -3, 0));
    d = m.data();
    expect(d.verticalSpeedFpm).toBeLessThan(-300);
    expect(d.altitudeFt).toBeLessThan(before);
    expect(m.crashed).toBeNull();
  });

  it('holds attitude hands-off for two minutes', () => {
    const m = airborne(id);
    run(m, 120);
    const d = m.data();
    expect(m.crashed).toBeNull();
    expect(Math.abs(d.rollDeg)).toBeLessThan(1);
    expect(Math.abs(d.pitchDeg)).toBeLessThan(3);
    expect(d.loadFactor).toBeCloseTo(1, 1);
  });

  it('stays controllable in wind and turbulence', () => {
    const m = airborne(id);
    m.wind = { from: 90 * DEG, speed: 10, turbulence: 1.5 };
    m.spawn({ lat: LAT, lon: LON, alt: 1500, heading: 0, speed: (cfg.speeds.cruise * 0.9) / MS_TO_KT });
    run(m, 60, (f) => {
      expect(Math.abs(f.data().rollDeg)).toBeLessThan(25);
    });
    // Wind from the east drifts the aircraft west.
    expect(m.lon).toBeLessThan(LON);
    expect(m.crashed).toBeNull();
  });

  it('stalls without assistance when held nose-up at idle', () => {
    const m = airborne(id, 3000);
    m.assistEnabled = false;
    m.input.throttle = 0;
    let stalled = false;
    run(m, 40, (f) => {
      f.input.pitch = 0.8;
      stalled ||= f.data().stalled;
    });
    expect(stalled).toBe(true);
    for (const v of [...m.vel, ...m.omega, m.alt]) expect(Number.isFinite(v)).toBe(true);
  });

  it('assist prevents the stall at idle with full back stick', () => {
    const m = airborne(id, 3000);
    m.input.throttle = 0;
    run(m, 40, (f) => {
      f.input.pitch = 1;
      expect(f.data().stalled).toBe(false);
    });
  });

  it('gives the same flight at 30, 60 and 144 FPS', () => {
    const end = [30, 60, 144].map((fps) => {
      const m = airborne(id);
      m.input.roll = 0.3;
      m.input.pitch = 0.1;
      while (m.time < 10 - 1e-6) m.update(1 / fps);
      return m;
    });
    // The step count may differ by one frame's worth at the cut-off.
    const spread = (f: (m: FlightModel) => number) => Math.max(...end.map(f)) - Math.min(...end.map(f));
    expect(spread((m) => m.data().rollDeg)).toBeLessThan(0.5);
    expect(spread((m) => m.alt)).toBeLessThan(1);
  });

  it('crashes when flown into the ground', () => {
    const m = airborne(id, 300);
    run(m, 60, (f) => fly(f, -12, 0));
    expect(m.crashed).not.toBeNull();
  });

  it('burns fuel and loses thrust when it runs out', () => {
    const m = airborne(id);
    const before = m.fuel;
    run(m, 10);
    expect(m.fuel).toBeLessThan(before);
    m.fuel = 0;
    run(m, 15);
    expect(m.engine).toBeLessThan(0.01);
  });
});

it('the airliner lands and stops', () => {
  const cfg = AIRCRAFT.strait200;
  const m = new FlightModel(cfg);
  m.input = { ...m.input, throttle: 0.35, flapDetent: 4, gearDown: true };
  m.spawn({ lat: LAT, lon: LON, alt: 150, heading: 0, speed: cfg.speeds.approach / MS_TO_KT, pitch: 3 * DEG });
  let touchdownFpm = 0;
  run(m, 130, (f) => {
    const d = f.data();
    if (d.onGround) {
      if (!touchdownFpm) touchdownFpm = d.verticalSpeedFpm;
      f.input.throttle = 0;
      f.input.pitch = 0;
      f.input.brake = 1;
      return;
    }
    const targetFpm = d.aglFt < 45 ? -150 : -700;
    fly(f, Math.max(-5, Math.min(6, (targetFpm - d.verticalSpeedFpm) / 200)), 0);
    f.input.throttle = Math.max(0, Math.min(1, 0.35 + (cfg.speeds.approach - d.iasKt) * 0.04));
  });
  expect(m.crashed).toBeNull();
  expect(touchdownFpm).toBeLessThan(0);
  expect(touchdownFpm).toBeGreaterThan(-600);
  expect(m.data().groundSpeedKt).toBeLessThan(1);
});
