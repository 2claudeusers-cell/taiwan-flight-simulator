import { DEG, clamp, smoothstep } from '../physics/math';

export type WeatherId = 'clear' | 'few' | 'cloudy' | 'overcast' | 'rain' | 'fog' | 'windy';

export interface Weather {
  label: string;
  /** Horizontal visibility at sea level (m). */
  visibility: number;
  /** Height over which haze or fog thins out (m). */
  hazeHeight: number;
  /** Cloud layer: amount 0..1, base and top above sea level (m). */
  coverage: number;
  base: number;
  top: number;
  /** 0..1 */
  rain: number;
  /** Extra gust strength (m/s), added to the part caused by the wind. */
  turbulence: number;
  /** Tyre grip relative to a dry runway. */
  grip: number;
  /** Wind speed the menu suggests (kt). */
  windKt: number;
}

export const WEATHER: Record<WeatherId, Weather> = {
  clear: { label: '晴朗', visibility: 80000, hazeHeight: 1500, coverage: 0, base: 1500, top: 2300, rain: 0, turbulence: 0, grip: 1, windKt: 5 },
  few: { label: '少雲', visibility: 60000, hazeHeight: 1500, coverage: 0.25, base: 1400, top: 2300, rain: 0, turbulence: 0, grip: 1, windKt: 5 },
  cloudy: { label: '多雲', visibility: 40000, hazeHeight: 1600, coverage: 0.52, base: 1300, top: 2500, rain: 0, turbulence: 0.3, grip: 1, windKt: 8 },
  overcast: { label: '陰天', visibility: 15000, hazeHeight: 1800, coverage: 1, base: 900, top: 1900, rain: 0, turbulence: 0.3, grip: 1, windKt: 8 },
  rain: { label: '雨', visibility: 6000, hazeHeight: 2500, coverage: 1, base: 600, top: 2600, rain: 1, turbulence: 0.7, grip: 0.62, windKt: 14 },
  fog: { label: '霧', visibility: 800, hazeHeight: 130, coverage: 0.2, base: 1400, top: 2200, rain: 0, turbulence: 0, grip: 0.8, windKt: 2 },
  windy: { label: '強風', visibility: 50000, hazeHeight: 1500, coverage: 0.42, base: 1300, top: 2200, rain: 0, turbulence: 1.2, grip: 1, windKt: 24 },
};

/** Haze extinction (1/m) at a height; 2% contrast remains at the visibility distance. */
export const extinction = (w: Weather, alt: number) => (3.912 / w.visibility) * Math.exp(-Math.max(0, alt) / w.hazeHeight);

/** How solid the cloud layer is: 0 for separate clouds, 1 for a closed deck. */
const closed = (w: Weather) => smoothstep(0.7, 1, w.coverage);

/** 0..1, how deep a height is inside a closed cloud deck. */
export const inDeck = (w: Weather, alt: number) =>
  closed(w) * smoothstep(w.base, w.base + 120, alt) * (1 - smoothstep(w.top - 300, w.top, alt));

/** Share of direct sunlight that reaches a height, 0..1. */
export function sunlight(w: Weather, alt: number): number {
  const deck = 1 - closed(w) * (1 - smoothstep(w.base, w.top - 100, alt));
  // Vertical path through the fog layer.
  const fog = Math.exp(-0.25 * extinction(w, alt) * w.hazeHeight);
  return clamp(deck * fog, 0, 1);
}

/** Gust strength (m/s) at a height, including the rougher air inside cloud. */
export const gustiness = (w: Weather, alt: number, windKt: number) => windKt * 0.04 + w.turbulence + 0.8 * inDeck(w, alt);

/** Local sunrise and sunset in Taiwan (hours, UTC+8), good to a few minutes. */
export function sunTimes(date: Date): { rise: number; set: number } {
  const lat = 24 * DEG, lon = 121;
  const day = (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 1)) / 86400e3;
  const g = (2 * Math.PI * day) / 365;
  const declination = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g);
  const equation = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const noon = 12 - ((lon - 120) * 4 + equation) / 60;
  const half = Math.acos((Math.sin(-0.833 * DEG) - Math.sin(lat) * Math.sin(declination)) / (Math.cos(lat) * Math.cos(declination))) / DEG / 15;
  return { rise: noon - half, set: noon + half };
}

export const visibilityText = (w: Weather) => (w.visibility < 1000 ? `${w.visibility} 公尺` : `${Math.round(w.visibility / 1000)} 公里`);
