import type { FlightSettings } from '../../config/settings';
import type { AircraftId } from '../aircraft/config';
import { AIRPORTS, localOffset, offsetPosition, runwayCoords } from '../airport/airports';
import type { AirportId, Runway } from '../airport/airports';
import { DEG } from '../physics/math';
import type { WeatherId } from '../weather/weather';

/** The aiming point is this far beyond the threshold (m); the glide path meets the ground there. */
export const AIM = 300;
const GLIDE = Math.tan(3 * DEG);

export interface Gate {
  /** Radians, metres above sea level. */
  lat: number;
  lon: number;
  alt: number;
  /** The aircraft counts as through when it is this close, sideways and in height (m). */
  radius: number;
}

export interface RunwayRef {
  airport: AirportId;
  runway: number;
  end: 0 | 1;
}

export type MissionId = 'first-landing' | 'taipei-tour' | 'crosswind' | 'airliner-hop' | 'fog';

export interface Mission {
  id: MissionId;
  name: string;
  /** What to do, in one or two sentences. */
  brief: string;
  level: '入門' | '中等' | '困難';
  minutes: number;
  aircraft: AircraftId;
  from: RunwayRef;
  /** Metres before the threshold on the glide path; without it the flight starts on the runway. */
  finalStart?: number;
  hour: number;
  weather: WeatherId;
  windFromDeg: number;
  windKt: number;
  gates: Gate[];
  land: RunwayRef;
}

export const runwayOf = (r: RunwayRef): Runway => AIRPORTS[r.airport].runways[r.runway];
export const endOf = (r: RunwayRef) => runwayOf(r).ends[r.end];
/** True heading for landing or taking off on this end (rad). */
export const headingOf = (r: RunwayRef) => runwayOf(r).heading + (r.end ? Math.PI : 0);

/** Metres past the landing threshold and to the right of the centreline, as the landing pilot sees it. */
export function landingAxes(ref: RunwayRef, lat: number, lon: number): [along: number, across: number] {
  const r = runwayOf(ref);
  const [a, c] = runwayCoords(r, lat, lon);
  const { displaced } = r.ends[ref.end];
  return ref.end ? [r.length - a - displaced, -c] : [a - displaced, c];
}

/** Height above sea level of the 3 degree glide path (m). */
export const glideAltitude = (ref: RunwayRef, along: number) => endOf(ref).elevation + Math.max(0, AIM - along) * GLIDE;

/** Point on the glide path, `distance` metres before the threshold. */
export function finalPoint(ref: RunwayRef, distance: number) {
  const end = endOf(ref), h = headingOf(ref), d = end.displaced - distance;
  return { ...offsetPosition(end.lat, end.lon, Math.sin(h) * d, Math.cos(h) * d), alt: glideAltitude(ref, -distance), heading: h };
}

const at = (lat: number, lon: number, alt: number, radius: number): Gate => ({ lat: lat * DEG, lon: lon * DEG, alt, radius });
const onFinal = (ref: RunwayRef, distance: number, radius: number): Gate => {
  const { lat, lon, alt } = finalPoint(ref, distance);
  return { lat, lon, alt, radius };
};

const SONGSHAN_10: RunwayRef = { airport: 'RCSS', runway: 0, end: 0 };
const SONGSHAN_28: RunwayRef = { airport: 'RCSS', runway: 0, end: 1 };
const TAOYUAN_05L: RunwayRef = { airport: 'RCTP', runway: 0, end: 0 };
const TAOYUAN_23R: RunwayRef = { airport: 'RCTP', runway: 0, end: 1 };
const KAOHSIUNG_09: RunwayRef = { airport: 'RCKH', runway: 0, end: 0 };

export const MISSIONS: readonly Mission[] = [
  {
    id: 'first-landing', name: '第一次降落', level: '入門', minutes: 2,
    brief: '你已經對準松山機場 10 跑道。慢慢下降，輕輕放下，然後煞車停住。',
    aircraft: 'swallow', from: SONGSHAN_10, finalStart: 3500, hour: 10, weather: 'clear', windFromDeg: 90, windKt: 4,
    gates: [], land: SONGSHAN_10,
  },
  {
    id: 'taipei-tour', name: '臺北 101 觀光', level: '入門', minutes: 9,
    brief: '從松山起飛，依序穿過光圈，從臺北 101 旁邊飛過，再回到松山降落。',
    aircraft: 'swallow', from: SONGSHAN_10, hour: 16.2, weather: 'few', windFromDeg: 90, windKt: 5,
    gates: [
      at(25.066, 121.59, 330, 220), at(25.045, 121.578, 470, 220), at(25.0385, 121.555, 470, 220),
      at(25.05, 121.512, 400, 240), onFinal(SONGSHAN_10, 3300, 150),
    ],
    land: SONGSHAN_10,
  },
  {
    id: 'crosswind', name: '強側風降落', level: '中等', minutes: 3,
    brief: '高雄吹著強勁的南風。機頭要偏向風的方向才能對準跑道，落地前再把機頭轉正。',
    aircraft: 'swallow', from: KAOHSIUNG_09, finalStart: 4500, hour: 14, weather: 'windy', windFromDeg: 170, windKt: 15,
    gates: [], land: KAOHSIUNG_09,
  },
  {
    id: 'airliner-hop', name: '客機短程：松山到桃園', level: '中等', minutes: 8,
    brief: '駕駛客機從松山起飛，繞過觀音山，從海上進場降落桃園機場。記得收放起落架和襟翼。',
    aircraft: 'strait200', from: SONGSHAN_28, hour: 9, weather: 'few', windFromDeg: 240, windKt: 6,
    gates: [at(25.088, 121.45, 750, 450), at(25.2, 121.385, 1000, 500), onFinal(TAOYUAN_23R, 11000, 450), onFinal(TAOYUAN_23R, 5000, 240)],
    land: TAOYUAN_23R,
  },
  {
    id: 'fog', name: '濃霧進場', level: '困難', minutes: 4,
    brief: '桃園能見度只有 800 公尺。相信儀表和下滑道提示，接近跑道時才看得到它。',
    aircraft: 'strait200', from: TAOYUAN_05L, finalStart: 9000, hour: 7.5, weather: 'fog', windFromDeg: 50, windKt: 3,
    gates: [], land: TAOYUAN_05L,
  },
];

/** Direction a ring faces: towards the arriving aircraft, and for the last one half turned to the runway (rad). */
export function gateHeading({ gates, from, land }: Mission, i: number): number {
  const course = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => localOffset(a.lat, a.lon, b.lat, b.lon);
  const [e1, n1] = course(gates[i - 1] ?? endOf(from), gates[i]);
  if (gates[i + 1]) return Math.atan2(e1, n1);
  const [e2, n2] = course(gates[i], endOf(land));
  const l1 = Math.hypot(e1, n1), l2 = Math.hypot(e2, n2);
  return Math.atan2(e1 / l1 + e2 / l2, n1 / l1 + n2 / l2);
}

export const missionById = (id: string | null | undefined): Mission | null => MISSIONS.find((m) => m.id === id) ?? null;

/** Settings of the flight to start: a mission decides everything except the graphics. */
export function flightFor(settings: FlightSettings): FlightSettings {
  const m = missionById(settings.mission);
  if (!m) return { ...settings, mission: null };
  return {
    ...settings, aircraft: m.aircraft, airport: m.from.airport, runway: m.from.runway, end: m.from.end,
    start: m.finalStart ? 'air' : 'runway', destination: m.land.airport,
    hour: m.hour, weather: m.weather, windFromDeg: m.windFromDeg, windKt: m.windKt,
  };
}
