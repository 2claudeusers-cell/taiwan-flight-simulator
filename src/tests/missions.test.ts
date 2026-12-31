import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../config/settings';
import { AIRCRAFT } from '../game/aircraft/config';
import { gradeTerrain, localOffset } from '../game/airport/airports';
import { MissionRun, scoreLanding } from '../game/missions/MissionRun';
import {
  MISSIONS, endOf, finalPoint, flightFor, headingOf, landingAxes, missionById,
} from '../game/missions/missions';
import type { Mission } from '../game/missions/missions';
import { missionSpawn } from '../game/missions/spawn';
import { FIXED_DT, FlightModel } from '../game/physics/FlightModel';
import type { FlightData } from '../game/physics/FlightModel';
import { DEG, M_TO_FT, MS_TO_KT } from '../game/physics/math';
import { WEATHER, gustiness } from '../game/weather/weather';
import { flyMission } from './pilot';

function attempt(mission: Mission, limit = 900) {
  const cfg = AIRCRAFT[mission.aircraft];
  // Flat ground at sea level away from airports; the browser check covers real terrain.
  const m = new FlightModel(cfg, (lat, lon) => gradeTerrain(lat, lon, 0));
  const weather = WEATHER[mission.weather];
  m.wind = { from: mission.windFromDeg * DEG, speed: mission.windKt / MS_TO_KT, turbulence: 0 };
  m.grip = weather.grip;
  missionSpawn(m, mission);
  const run = new MissionRun(mission);
  let t = 0;
  while (!run.result && t < limit) {
    m.wind.turbulence = gustiness(weather, m.alt, mission.windKt);
    for (let i = 0; i < 2; i++) m.step(FIXED_DT);
    t += 2 * FIXED_DT;
    run.update(m.data(), 2 * FIXED_DT);
    flyMission(m, run);
  }
  return { m, run, t };
}

describe('mission geometry', () => {
  it('measures from the landing threshold on both runway ends', () => {
    for (const { land } of MISSIONS) {
      const p = finalPoint(land, 2000);
      const [along, across] = landingAxes(land, p.lat, p.lon);
      expect(along).toBeCloseTo(-2000, 0);
      expect(Math.abs(across)).toBeLessThan(1);
      expect(p.alt - endOf(land).elevation).toBeCloseTo(2300 * Math.tan(3 * DEG), 1);
    }
  });
  it('leaves room to turn between gates', () => {
    for (const { gates, aircraft } of MISSIONS) {
      gates.slice(1).forEach((g, i) => {
        const [e, n] = localOffset(gates[i].lat, gates[i].lon, g.lat, g.lon);
        expect(Math.hypot(e, n)).toBeGreaterThan(aircraft === 'swallow' ? 1500 : 5000);
      });
    }
  });
  it('sets up the flight and keeps the graphics choice', () => {
    const s = flightFor({ ...DEFAULT_SETTINGS, quality: 'low', mission: 'airliner-hop' });
    expect(s).toMatchObject({ aircraft: 'strait200', airport: 'RCSS', end: 1, quality: 'low', destination: 'RCTP' });
    expect(flightFor({ ...DEFAULT_SETTINGS, mission: 'gone' as never }).mission).toBeNull();
    expect(missionById(null)).toBeNull();
  });
});

describe('landing score', () => {
  const perfect = { fpm: 90, across: 1, along: 320, bounces: 0 };
  it('gives full marks to a gentle landing in the right place', () => {
    expect(scoreLanding('swallow', perfect)).toMatchObject({ score: 100, stars: 3 });
  });
  it('takes points off for each mistake', () => {
    for (const worse of [{ fpm: 450 }, { across: 14 }, { along: 900 }, { bounces: 1 }]) {
      expect(scoreLanding('swallow', { ...perfect, ...worse }).score).toBeLessThan(95);
    }
    expect(scoreLanding('swallow', { fpm: 900, across: 28, along: 1900, bounces: 4 }).score).toBe(0);
  });
});

describe('mission rules', () => {
  const tour = missionById('taipei-tour')!;
  const data = (over: Partial<FlightData>) => ({
    lat: tour.gates[0].lat, lon: tour.gates[0].lon, altitudeFt: tour.gates[0].alt * M_TO_FT, aglFt: 1000,
    verticalSpeedFpm: 0, groundSpeedKt: 90, headingDeg: 90, onGround: false, crashed: null, ...over,
  }) as FlightData;

  it('counts gates in order and only at the right height', () => {
    const run = new MissionRun(tour);
    run.update(data({ lat: tour.gates[1].lat, lon: tour.gates[1].lon, altitudeFt: tour.gates[1].alt * M_TO_FT }), 0.02);
    run.update(data({ altitudeFt: (tour.gates[0].alt + 400) * M_TO_FT }), 0.02);
    expect(run.gate).toBe(0);
    run.update(data({}), 0.02);
    expect(run.gate).toBe(1);
  });
  it('does not end when landing before the last gate', () => {
    const run = new MissionRun(tour);
    run.update(data({ altitudeFt: 3000 }), 1);
    run.update(data({ altitudeFt: 13, aglFt: 0, onGround: true, groundSpeedKt: 0 }), 0.02);
    expect(run.result).toBeNull();
  });
  it('fails after a crash and after landing in the wrong place', () => {
    const crash = new MissionRun(tour);
    crash.update(data({ crashed: '撞上建築物' }), 0.02);
    expect(crash.result).toMatchObject({ success: false, reason: '撞上建築物' });
    const away = new MissionRun(missionById('first-landing')!);
    away.update(data({}), 1);
    away.update(data({ aglFt: 0, onGround: true, groundSpeedKt: 0 }), 0.02);
    expect(away.result?.success).toBe(false);
  });
  it('points to the runway once the gates are done', () => {
    const run = new MissionRun(missionById('fog')!);
    const p = finalPoint(run.mission.land, 5000);
    const g = run.guidance(data({ ...p, altitudeFt: p.alt * M_TO_FT, headingDeg: headingOf(run.mission.land) / DEG }));
    expect(g.landing).toBe(true);
    expect(g.distance).toBeCloseTo(5000, -1);
    expect(Math.abs(g.climbFt)).toBeLessThan(5);
    expect(Math.abs(g.turn)).toBeLessThan(1);
  });
});

describe.each(MISSIONS.map((m) => [m.id, m] as const))('can be flown: %s', (_id, mission) => {
  it('is completed by the test pilot', () => {
    const { run, t } = attempt(mission);
    expect(run.result).toMatchObject({ success: true });
    expect(run.result!.score).toBeGreaterThan(40);
    // The advertised length is honest.
    expect(t / 60).toBeLessThan(mission.minutes + 1);
  });
});
