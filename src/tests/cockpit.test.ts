import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../game/aircraft/config';
import { AIRSPEED, ALTIMETER, FUEL, VSI, needleAngle, turnNeedle } from '../game/aircraft/cockpit/gaugeMath';
import { AIRPORTS } from '../game/airport/airports';
import { CameraRig } from '../game/camera/CameraRig';
import type { CameraSubject } from '../game/camera/CameraRig';
import { airportCentre, navigate, route } from '../game/navigation/navigation';
import { FlightModel } from '../game/physics/FlightModel';
import { engineSpeed } from '../game/physics/aero';
import { DEG, quatFromEuler } from '../game/physics/math';

describe('gauges', () => {
  it('points the airspeed and fuel needles proportionally and stops at the pegs', () => {
    expect(needleAngle(AIRSPEED, 100)).toBeCloseTo(165);
    expect(needleAngle(AIRSPEED, 500)).toBe(330);
    expect(needleAngle(FUEL, 0.5)).toBeCloseTo(0);
  });
  it('reads altitude with two needles', () => {
    expect(ALTIMETER.hundreds(2500)).toBeCloseTo(180);
    expect(ALTIMETER.thousands(2500)).toBeCloseTo(90);
    expect(ALTIMETER.hundreds(-100)).toBeCloseTo(324);
  });
  it('puts zero climb on the left and climbs upward', () => {
    expect(needleAngle(VSI, 0)).toBe(270);
    expect(needleAngle(VSI, 500)).toBeGreaterThan(270);
  });
  it('marks a standard-rate turn', () => {
    expect(turnNeedle(3)).toBe(20);
    expect(turnNeedle(-3)).toBe(-20);
  });
});

describe('engine speed', () => {
  it('runs from zero through idle to maximum', () => {
    const prop = AIRCRAFT.swallow.engine, jet = AIRCRAFT.strait200.engine;
    expect(engineSpeed(prop, 0)).toBe(0);
    expect(engineSpeed(prop, prop.idle)).toBeCloseTo(729);
    expect(engineSpeed(prop, 1)).toBeCloseTo(2700);
    expect(engineSpeed(jet, jet.idle)).toBeCloseTo(21);
    expect(engineSpeed(jet, 1)).toBeCloseTo(100);
  });
});

describe('navigation', () => {
  it('gives distance and bearing', () => {
    const north = route(24 * DEG, 121 * DEG, 25 * DEG, 121 * DEG);
    expect(north.distanceNm).toBeCloseTo(60, 0);
    expect(north.bearingDeg).toBeCloseTo(0);
    expect(route(24 * DEG, 121 * DEG, 24 * DEG, 120 * DEG).bearingDeg).toBeCloseTo(270, 0);
  });
  it('finds the nearest airport or the chosen one, and the time to it', () => {
    const { lat, lon } = airportCentre(AIRPORTS.RCSS);
    expect(navigate(lat, lon, 100, 'nearest').airport.id).toBe('RCSS');
    const kaohsiung = navigate(lat, lon, 100, 'RCKH');
    expect(kaohsiung.distanceNm).toBeGreaterThan(155);
    expect(kaohsiung.distanceNm).toBeLessThan(170);
    expect(kaohsiung.minutes).toBeCloseTo(kaohsiung.distanceNm * 0.6);
    expect(navigate(lat, lon, 0, 'RCKH').minutes).toBeNull();
  });
});

describe('turn rate', () => {
  it('matches the heading change in a banked turn', () => {
    const cfg = AIRCRAFT.swallow;
    const flight = new FlightModel(cfg);
    flight.spawn({ lat: 25 * DEG, lon: 121 * DEG, alt: 1000, heading: 0, speed: 55 });
    flight.input.throttle = 0.7;
    flight.input.roll = 1;
    for (let i = 0; i < 90; i++) flight.step(1 / 120);
    flight.input.roll = 0;
    for (let i = 0; i < 360; i++) flight.step(1 / 120);
    const before = flight.data();
    for (let i = 0; i < 120; i++) flight.step(1 / 120);
    const after = flight.data();
    expect(before.turnRateDeg).toBeGreaterThan(1);
    expect(after.headingDeg - before.headingDeg).toBeCloseTo((before.turnRateDeg + after.turnRateDeg) / 2, 0);
  });
});

describe('cockpit camera', () => {
  const subject = (roll: number, pitch: number, yaw: number): CameraSubject => ({
    yaw, pitch, attitude: quatFromEuler({ roll, pitch, yaw }), velocity: [60, 0, 0], groundBelow: () => -300,
  });
  const rig = () => {
    const r = new CameraRig({ distance: 13, height: 3 }, [0.06, -0.27, -0.63]);
    r.reset(0);
    r.next(subject(0, 0, 0));
    return r;
  };
  it('puts the eye in the left seat and looks forward', () => {
    const { offset, direction } = rig().update(subject(0, 0, 90 * DEG), 1 / 60);
    // Heading east: forward is east, left is north.
    expect(offset[0]).toBeCloseTo(0.06);
    expect(offset[1]).toBeCloseTo(0.27);
    expect(offset[2]).toBeCloseTo(0.63);
    expect(direction[0]).toBeGreaterThan(0.95);
  });
  it('banks with the aircraft and keeps the axes square', () => {
    const { direction: d, up: u } = rig().update(subject(30 * DEG, 0, 0), 1 / 60);
    // Heading north, banked right: the head leans east.
    expect(u[0]).toBeCloseTo(Math.sin(30 * DEG) * Math.cos(13 * DEG), 2);
    expect(d[0] * u[0] + d[1] * u[1] + d[2] * u[2]).toBeCloseTo(0, 6);
  });
  it('stays in the cockpit after a restart', () => {
    const r = rig();
    r.reset(0);
    expect(r.mode).toBe('cockpit');
  });
});
