import type { AircraftId } from '../aircraft/config';
import { AIRPORTS, localOffset } from '../airport/airports';
import type { FlightData } from '../physics/FlightModel';
import { DEG, M_TO_FT, clamp } from '../physics/math';
import { AIM, endOf, glideAltitude, landingAxes, runwayOf } from './missions';
import type { Mission } from './missions';

export interface Touchdown {
  /** Rate of descent just before the wheels touched (ft/min, positive). */
  fpm: number;
  /** Metres from the centreline and beyond the threshold. */
  across: number;
  along: number;
  bounces: number;
}

export interface ScoreLine {
  label: string;
  value: string;
  points: number;
  max: number;
}

export interface MissionResult {
  success: boolean;
  /** Why it failed. */
  reason?: string;
  score: number;
  stars: number;
  lines: ScoreLine[];
}

/** Rate of descent (ft/min) that still gets full marks, and the one that gets none. */
const TOUCH: Record<AircraftId, [soft: number, hard: number]> = { swallow: [180, 600], strait200: [260, 800] };

/** 1 up to `good`, falling to 0 at `bad`. */
const grade = (value: number, good: number, bad: number) => clamp((bad - value) / (bad - good), 0, 1);

export function scoreLanding(aircraft: AircraftId, t: Touchdown): MissionResult {
  const line = (label: string, value: string, share: number, max: number): ScoreLine => ({ label, value, points: Math.round(share * max), max });
  const miss = Math.abs(t.along - AIM);
  const lines = [
    line('落地力道', `每分鐘 ${Math.round(t.fpm)} 呎`, grade(t.fpm, ...TOUCH[aircraft]), 40),
    line('對準中心線', `偏 ${Math.abs(t.across).toFixed(1)} 公尺`, grade(Math.abs(t.across), 3, 25), 25),
    line('觸地位置', `跑道頭後 ${Math.round(t.along)} 公尺`, grade(miss, 200, 1000), 20),
    line('平穩', t.bounces ? `彈跳 ${t.bounces} 次` : '沒有彈跳', grade(t.bounces, 0, 2), 15),
  ];
  const score = lines.reduce((sum, l) => sum + l.points, 0);
  return { success: true, score, stars: score >= 85 ? 3 : score >= 60 ? 2 : 1, lines };
}

export interface Guidance {
  /** Short name for instruments. */
  name: string;
  title: string;
  lat: number;
  lon: number;
  distance: number;
  /** Where the target is relative to the nose (deg, positive right). */
  turn: number;
  /** How far the target height, or the glide path, is above the aircraft (ft). */
  climbFt: number;
  /** Metres right of the runway centreline, as the landing pilot sees it. */
  across: number;
  landing: boolean;
}

/** Follows one attempt at a mission. Knows nothing about graphics, so it can be tested alone. */
export class MissionRun {
  gate = 0;
  touchdown: Touchdown | null = null;
  result: MissionResult | null = null;
  private airborne = false;
  /** Seconds in the air since the last contact. */
  private airTime = 0;
  private sink = 0;

  constructor(readonly mission: Mission) {}

  /** Call once per frame with the newest flight data. */
  update(d: FlightData, dt: number) {
    if (this.result) return;
    if (d.crashed) {
      this.fail(d.crashed);
      return;
    }
    const target = this.mission.gates[this.gate];
    if (target) {
      const [e, n] = localOffset(d.lat, d.lon, target.lat, target.lon);
      if (Math.hypot(e, n) < target.radius && Math.abs(target.alt - d.altitudeFt / M_TO_FT) < target.radius) this.gate++;
    }
    if (!d.onGround) {
      this.airTime += dt;
      this.sink = Math.max(0, -d.verticalSpeedFpm);
      // A hop on the take-off run is not a flight yet.
      if (d.aglFt > 20) this.airborne = true;
      return;
    }
    const contact = this.airTime > 0.25;
    this.airTime = 0;
    if (!this.airborne || this.gate < this.mission.gates.length) {
      this.touchdown = null;
      return;
    }
    const [along, across] = landingAxes(this.mission.land, d.lat, d.lon);
    if (!this.touchdown) this.touchdown = { fpm: this.sink, across, along, bounces: 0 };
    else if (contact) {
      this.touchdown.bounces++;
      this.touchdown.fpm = Math.max(this.touchdown.fpm, this.sink);
    }
    if (d.groundSpeedKt < 4) this.finish(along, across);
  }

  private finish(along: number, across: number) {
    const { land, aircraft } = this.mission;
    const r = runwayOf(land), { displaced } = endOf(land);
    const t = this.touchdown!;
    // The part before a displaced threshold is for take-off only, but stopping anywhere on the pavement counts.
    const on = (a: number, c: number) => a > -displaced && a < r.length - displaced && Math.abs(c) < r.width / 2 + 1;
    const name = `${AIRPORTS[land.airport].name} ${endOf(land).name} 跑道`;
    if (!on(t.along, t.across)) this.fail(`沒有在${name}上觸地`);
    else if (!on(along, across)) this.fail('衝出跑道');
    else this.result = scoreLanding(aircraft, t);
  }

  private fail(reason: string) {
    this.result = { success: false, reason, score: 0, stars: 0, lines: [] };
  }

  /** What to aim for now: the next gate, then the runway. */
  guidance(d: FlightData): Guidance {
    const { gates, land } = this.mission;
    const alt = d.altitudeFt / M_TO_FT;
    const g = gates[this.gate];
    const end = endOf(land);
    const target = g ?? end;
    const [e, n] = localOffset(d.lat, d.lon, target.lat, target.lon);
    const turn = (((Math.atan2(e, n) / DEG - d.headingDeg) % 360) + 540) % 360 - 180;
    const base = { lat: target.lat, lon: target.lon, turn };
    if (g) {
      return {
        ...base, name: `WP${this.gate + 1}`, title: `光圈 ${this.gate + 1} / ${gates.length}`,
        distance: Math.hypot(e, n), climbFt: (g.alt - alt) * M_TO_FT, across: 0, landing: false,
      };
    }
    const [along, across] = landingAxes(land, d.lat, d.lon);
    // Heights are those of the wheels, not of the centre of gravity.
    const wheels = end.elevation + d.aglFt / M_TO_FT;
    const height = along > -2000 ? Math.min(alt, wheels) : alt;
    return {
      ...base, name: land.airport, title: `降落：${AIRPORTS[land.airport].city} ${end.name} 跑道`,
      distance: Math.max(0, -along), climbFt: (glideAltitude(land, along) - height) * M_TO_FT, across, landing: true,
    };
  }
}
